import { Client, Pool } from 'pg';
import { createAuth, desktopOrigin, type AuthEnv } from './auth';
import { ApiError, handleData, isReadRequest } from './data';

type Binding = { connectionString: string };
interface Env extends AuthEnv {
  ASSETS: { fetch(request: Request): Promise<Response> };
  APP_DB: Binding;
  AUTH_DB: Binding;
  MAINTENANCE_DB?: Binding;
  LOCAL_APP_DB_URL?: string;
  LOCAL_AUTH_DB_URL?: string;
  MAINTENANCE_MODE?: string;
}

const desktopHeader = 'x-chitieu-desktop';
const readAuthRoutes = new Set(['get-session', 'ok']);
const authRoutes = new Set([
  ...readAuthRoutes, 'sign-in/email', 'sign-up/email', 'sign-out', 'request-password-reset',
  'reset-password', 'verify-email', 'send-verification-email',
]);

function connection(binding: Binding | undefined, local?: string) {
  const url = binding?.connectionString || local;
  if (!url) throw new ApiError(503, 'DATABASE_UNAVAILABLE');
  return url;
}

function failure(status: number, message: string, code = message) {
  return Response.json({ code, message, details: null, hint: null }, { status });
}

function headersFor(response: Response) {
  const headers = new Headers(response.headers);
  headers.set('Cache-Control', 'private, no-store');
  headers.set('X-Content-Type-Options', 'nosniff');
  headers.set('Referrer-Policy', 'no-referrer');
  return headers;
}

async function appHeaders(response: Response, shell: boolean) {
  if (!shell) return response;
  const headers = new Headers(response.headers);
  const html = await response.clone().text();
  const hashes = await Promise.all(
    [...html.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/g)].map(([, source]) => source).filter(s => s.trim())
      .map(async source => {
        const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(source));
        return "'sha256-" + btoa(String.fromCharCode(...new Uint8Array(digest))) + "'";
      }),
  );
  headers.set('Content-Security-Policy', [
    "default-src 'self'", "base-uri 'self'", "object-src 'none'", "frame-ancestors 'none'",
    "form-action 'self'", "script-src 'self' " + hashes.join(' '), "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
    "img-src 'self' data: blob: https:", "font-src 'self' data: https:", "connect-src 'self'", "worker-src 'self' blob:",
  ].join('; '));
  headers.set('X-Content-Type-Options', 'nosniff');
  headers.set('X-Frame-Options', 'DENY');
  headers.set('Referrer-Policy', 'no-referrer');
  headers.set('Permissions-Policy', 'camera=(), microphone=(), geolocation=(), payment=()');
  return new Response(response.body, { status: response.status, headers });
}

async function api(request: Request, env: Env, url: URL) {
  const origin = request.headers.get('origin');
  const desktop = origin === desktopOrigin && request.headers.get(desktopHeader) === '1';
  if (origin && origin !== env.APP_URL && !desktop) return failure(403, 'ORIGIN_FORBIDDEN');
  if (request.headers.has('authorization') && !desktop) return failure(403, 'ORIGIN_FORBIDDEN');

  const authPath = url.pathname.startsWith('/api/auth/') ? url.pathname.slice('/api/auth/'.length) : null;
  const resource = url.pathname.startsWith('/api/v1/') ? url.pathname.slice('/api/v1/'.length) : '';
  if (authPath !== null && !authRoutes.has(authPath) && !/^reset-password\/[a-zA-Z0-9_-]+$/.test(authPath)) return failure(404, 'NOT_FOUND');
  if (authPath === null && !resource) return failure(404, 'NOT_FOUND');
  if (env.MAINTENANCE_MODE !== 'off'
    && !(authPath !== null ? readAuthRoutes.has(authPath) : isReadRequest(request, resource))) {
    return failure(503, 'MAINTENANCE');
  }
  if (!env.AUTH_SECRET || !env.APP_URL) return failure(503, 'AUTH_UNAVAILABLE');
  if (['sign-up/email', 'request-password-reset', 'send-verification-email'].includes(authPath ?? '')
    && (!env.BREVO_API_KEY || !env.EMAIL_FROM)) return failure(503, 'EMAIL_UNAVAILABLE');
  const pool = new Pool({ connectionString: connection(env.AUTH_DB, env.LOCAL_AUTH_DB_URL), max: 1 });
  try {
    const auth = createAuth(env, pool);
    if (authPath !== null) {
      const response = await auth.handler(request);
      const headers = headersFor(response);
      if (desktop) headers.delete('set-cookie');
      else headers.delete('set-auth-token');
      if (response.body && headers.get('content-type')?.includes('application/json')) {
        headers.delete('content-length');
        const data = await response.json() as { token?: string; session?: { token?: string } } | null;
        if (data) { delete data.token; if (data.session) delete data.session.token; }
        return Response.json(data, { status: response.status, headers });
      }
      return new Response(response.body, { status: response.status, headers });
    }
    const session = await auth.api.getSession({ headers: request.headers });
    if (!session) return failure(401, 'AUTH_REQUIRED');
    const client = new Client({ connectionString: connection(env.APP_DB, env.LOCAL_APP_DB_URL) });
    await client.connect();
    try {
      await client.query('begin');
      await client.query('set local statement_timeout = 10000');
      await client.query('set local role authenticated');
      await client.query("select set_config('request.jwt.claims', $1, true)", [
        JSON.stringify({ sub: session.user.id, email: session.user.email }),
      ]);
      const response = await handleData(client, request, resource, session.user.id);
      if (response.ok) await client.query('commit');
      else await client.query('rollback');
      const headers = new Headers(response.headers);
      if (response.ok && !isReadRequest(request, resource)) headers.set('x-chitieu-mutation', '1');
      return new Response(response.body, { status: response.status, headers });
    } catch (error) {
      await client.query('rollback');
      throw error;
    } finally {
      await client.end();
    }
  } finally {
    await pool.end();
  }
}

export default {
  async fetch(request: Request, env: Env) {
    const url = new URL(request.url);
    if (!url.pathname.startsWith('/api/')) {
      const shell = !/\.[^/]+$/.test(url.pathname);
      return appHeaders(await env.ASSETS.fetch(request), shell);
    }
    let response: Response;
    try {
      response = await api(request, env, url);
    } catch (error) {
      if (error instanceof ApiError) response = failure(error.status, error.message);
      else {
        const pgError = error as { code?: string; message?: string };
        if (['23503', '23505'].includes(pgError.code ?? '')) {
          response = failure(409, 'CONFLICT', pgError.code);
        } else if (pgError.code === '42501') {
          response = failure(403, 'FORBIDDEN', pgError.code);
        } else if (pgError.code === 'P0001' && /^[A-Z][A-Z_]+$/.test(pgError.message ?? '')) {
          response = failure(400, pgError.message!, pgError.code);
        } else if (pgError.code?.startsWith('22') || pgError.code === '23514') {
          response = failure(400, 'INVALID_REQUEST', pgError.code);
        } else {
          console.error('API request failed', pgError.code || 'UNKNOWN');
          response = failure(500, 'INTERNAL_ERROR');
        }
      }
    }
    return new Response(response.body, { status: response.status, headers: headersFor(response) });
  },

  async scheduled(_controller: unknown, env: Env) {
    if (env.MAINTENANCE_MODE !== 'off') return;
    const client = new Client({ connectionString: connection(env.MAINTENANCE_DB) });
    await client.connect();
    try {
      await client.query('select public.purge_expired_category_suggestion_state_v3()');
    } finally {
      await client.end();
    }
  },
};
