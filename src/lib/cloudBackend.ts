type DesktopRequest = (request: { path: string; method: string; headers: [string, string][]; body?: string }) =>
  Promise<{ status: number; headers: [string, string][]; body: string | null }>;
const desktop = () => (globalThis as typeof globalThis & { chitieuDesktopRequest?: DesktopRequest }).chitieuDesktopRequest;
export const usesCloudBackend = import.meta.env.VITE_BACKEND === 'cloudflare';
const appUrl = import.meta.env.VITE_APP_URL || globalThis.location?.origin;

export async function cloudRequest(path: string, init: RequestInit = {}): Promise<Response> {
  const bridge = desktop();
  if (bridge) {
    const reply = await bridge({
      path, method: init.method || 'GET', headers: Array.from(new Headers(init.headers)),
      body: typeof init.body === 'string' ? init.body : undefined,
    });
    return new Response(reply.body, { status: reply.status, headers: reply.headers });
  }
  return fetch(path, { ...init, credentials: 'same-origin' });
}

// The existing client already encodes the filters and RPC arguments used by the UI.
export const cloudDataFetch: typeof fetch = async (input, init) => {
  const request = new Request(input, init);
  const url = new URL(request.url);
  if (!url.pathname.startsWith('/rest/v1/')) throw new Error('Invalid data route');
  const headers = new Headers(request.headers);
  headers.delete('apikey');
  headers.delete('authorization');
  const response = await cloudRequest('/api/v1/' + url.pathname.slice(9) + url.search, {
    method: request.method, headers, signal: request.signal,
    body: request.body ? await request.text() : undefined,
  });
  if (response.headers.get('x-chitieu-mutation') === '1') window.dispatchEvent(new Event('chitieu-cloud-refresh'));
  return response;
};

type CloudUser = { id: string; email: string; is_anonymous: false };
type CloudSession = { user: CloudUser } | null;
const callbacks = new Set<(event: string, session: CloudSession) => void>();
let sessionVersion = 0;
function publish(event: string, session: CloudSession) {
  sessionVersion++;
  for (const callback of callbacks) callback(event, session);
}

async function authRequest(path: string, payload?: object) {
  const response = await cloudRequest('/api/auth/' + path, payload ? {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload),
  } : {});
  const data = await response.json();
  const error = response.ok ? null : Object.assign(new Error(data.message || 'AUTH_ERROR'), { code: data.code, status: response.status });
  return { data, error };
}
const loggedIn = (data: { user?: { id: string; email: string } } | null): CloudSession =>
  data?.user ? { user: { id: data.user.id, email: data.user.email, is_anonymous: false } } : null;

export const cloudAuth = {
  async getSession() {
    const { data, error } = await authRequest('get-session');
    if (error) throw error;
    return { data: { session: loggedIn(data) }, error: null };
  },
  onAuthStateChange(callback: (event: string, session: CloudSession) => void) {
    callbacks.add(callback);
    const restoreFocus = () => {
      const version = sessionVersion;
      void cloudAuth.getSession().then(({ data }) => {
        if (version === sessionVersion && !data.session && callbacks.has(callback)) callback('SIGNED_OUT', null);
      }).catch(() => {});
    };
    window.addEventListener('focus', restoreFocus);
    return { data: { subscription: { unsubscribe() {
      callbacks.delete(callback);
      window.removeEventListener('focus', restoreFocus);
    } } } };
  },
  async signInWithPassword(payload: { email: string; password: string }) {
    const reply = await authRequest('sign-in/email', payload);
    if (!reply.error) publish('SIGNED_IN', loggedIn(reply.data));
    return reply;
  },
  async signInAnonymously() {
    return { error: Object.assign(new Error('Anonymous login is disabled'), { code: 'anonymous_provider_disabled' }) };
  },
  async signUp(payload: { email: string; password: string }) {
    const name = payload.email.split('@')[0] || 'Chi Tiêu NTK';
    const reply = await authRequest('sign-up/email', { ...payload, name, callbackURL: appUrl + '/login?verified=1' });
    return { data: { user: null, session: null }, error: reply.error };
  },
  resetPasswordForEmail(email: string) {
    return authRequest('request-password-reset', { email, redirectTo: appUrl + '/reset-password' });
  },
  updateUser(payload: { password: string }) {
    const token = new URLSearchParams(window.location.search).get('token');
    return authRequest('reset-password', { newPassword: payload.password, token });
  },
  async signOut() {
    const reply = await authRequest('sign-out', {});
    if (!reply.error) publish('SIGNED_OUT', null);
    return reply;
  },
};

export function subscribeToCloudChanges(callback: () => void) {
  const visible = () => {
    if (!document.hidden) callback();
  };
  const timer = window.setInterval(visible, 10_000);
  window.addEventListener('focus', visible);
  window.addEventListener('online', visible);
  window.addEventListener('chitieu-cloud-refresh', visible);
  document.addEventListener('visibilitychange', visible);
  return () => {
    window.clearInterval(timer);
    window.removeEventListener('focus', visible);
    window.removeEventListener('online', visible);
    window.removeEventListener('chitieu-cloud-refresh', visible);
    document.removeEventListener('visibilitychange', visible);
  };
}
