type DesktopRequest = (request: { path: string; method: string; headers: [string, string][]; body?: string }) =>
  Promise<{ status: number; headers: [string, string][]; body: string | null }>;
const desktop = () => (globalThis as typeof globalThis & { chitieuDesktopRequest?: DesktopRequest }).chitieuDesktopRequest;
const appUrl = (!import.meta.env.DEV && import.meta.env.VITE_APP_URL) || globalThis.location?.origin;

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

function publishDataMutation(response: Response, path: string) {
  if (response.ok && response.headers.get('x-chitieu-mutation') === '1'
    && !path.endsWith('/rpc/get_category_suggestion_v3')) {
    window.dispatchEvent(new Event('chitieu-cloud-refresh'));
  }
}

export async function cloudSaveRpc(
  name: 'save_expense_v2' | 'save_expense_v3' | 'save_expenses_v2' | 'save_expenses_v3',
  payload: object, ids: string[], single = false,
): Promise<{ data: any; createdIds: string[] | null }> {
  const path = '/api/v1/rpc/' + name;
  const response = await cloudRequest(path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json',
      Accept: single ? 'application/vnd.pgrst.object+json' : 'application/json', Prefer: 'ntk-save-receipt=v1' },
    body: JSON.stringify(payload),
  });
  const data = await response.json().catch(() => null);
  if (!response.ok) throw Object.assign(new Error(data?.message || 'HTTP ' + response.status), {
    code: data?.code, details: data?.details ?? null, hint: data?.hint ?? null, status: response.status,
  });
  publishDataMutation(response, path);
  let createdIds: string[] | null = null;
  const header = response.headers.get('x-chitieu-save-receipt');
  if (header && header.length <= 4096) {
    try {
      const receipt = JSON.parse(header);
      const rows = single ? [data] : data;
      if (receipt?.v === 1 && Array.isArray(receipt.createdIds) && receipt.createdIds.length <= 100
        && new Set(receipt.createdIds).size === receipt.createdIds.length && Array.isArray(rows)
        && receipt.createdIds.every((id: unknown) => typeof id === 'string'
          && /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(id) && ids.includes(id)
          && rows.some(row => row?.id === id && row.deleted_at === null))) {
        createdIds = receipt.createdIds;
      }
    } catch { /* A confirmed row without valid metadata must not gain a new Undo. */ }
  }
  return { data, createdIds };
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
  publishDataMutation(response, url.pathname);
  return response;
};

export type CloudUser = { id: string; email: string; is_anonymous: false };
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
  const body = await response.text();
  let data;
  try {
    data = JSON.parse(body);
    if (data === null ? path !== 'get-session' : typeof data !== 'object' || Array.isArray(data)) {
      throw new Error('Unexpected authentication response');
    }
    if (response.ok && ((path === 'sign-in/email' && !loggedIn(data))
      || (path === 'get-session' && data !== null && !loggedIn(data))
      || (path === 'reset-password' && data?.status !== true))) {
      throw new Error('Incomplete authentication response');
    }
  } catch {
    return { data: null, error: Object.assign(new Error('AUTH_RESPONSE_INVALID'), {
      code: 'AUTH_RESPONSE_INVALID', status: response.status,
    }) };
  }
  const error = response.ok ? null : Object.assign(new Error(data?.message || 'AUTH_ERROR'), { code: data?.code, status: response.status });
  return { data, error };
}
const loggedIn = (data: { user?: { id: string; email: string } } | null): CloudSession =>
  typeof data?.user?.id === 'string' && typeof data.user.email === 'string'
    ? { user: { id: data.user.id, email: data.user.email, is_anonymous: false } }
    : null;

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
  async reconcilePasswordReset() {
    const version = sessionVersion;
    const { data } = await cloudAuth.getSession();
    if (data.session || version !== sessionVersion) return 'signed_in';
    publish('SIGNED_OUT', null);
    return 'signed_out';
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
