// Run with the owner URL of an isolated local database freshly created by setup.ts.
import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import bcrypt from 'bcryptjs';
import { Client } from 'pg';
import worker from '../../worker/index';

const connection = process.env.NTK_TARGET_DATABASE_URL;
if (!connection) throw new Error('Set NTK_TARGET_DATABASE_URL to the prepared local test database.');
const base = new URL(connection);
if (!['127.0.0.1', 'localhost'].includes(base.hostname)) throw new Error('Only loopback databases are allowed in this test.');
const owner = new Client({ connectionString: connection });
const appUrl = 'http://localhost:8787';
const roles = [['ntk_smoke_api', 'ntk_api'], ['ntk_smoke_auth', 'ntk_auth']] as const;
const users = [randomUUID(), randomUUID()];
const password = 'legacy-test-password';
const signupEmail = 'ntk-smoke-signup@example.test';
const providerFetch = globalThis.fetch;
const messages: { to: { email: string }[]; subject: string; textContent: string }[] = [];
const env = {
  APP_URL: appUrl,
  AUTH_SECRET: randomBytes(32).toString('hex'),
  BREVO_API_KEY: 'synthetic-brevo-key',
  EMAIL_FROM: 'ntk-smoke-sender@example.test',
  MAINTENANCE_MODE: 'off',
  APP_DB: { connectionString: '' },
  AUTH_DB: { connectionString: '' },
  ASSETS: { fetch: async () => new Response('<html><script>globalThis.loaded = true;</script></html>') },
};
globalThis.fetch = async (input, init) => {
  assert.equal(String(input), 'https://api.brevo.com/v3/smtp/email');
  assert.equal(init?.method, 'POST');
  assert.equal(new Headers(init?.headers).get('api-key'), env.BREVO_API_KEY);
  const message = JSON.parse(String(init?.body));
  assert.deepEqual(message.sender, { name: 'Chi Tiêu NTK', email: env.EMAIL_FROM });
  messages.push(message);
  return Response.json({ messageId: '<fixture@example.test>' }, { status: 201 });
};
await owner.connect();
try {
  const urls = [];
  for (const [login, role] of roles) {
    const secret = randomBytes(32).toString('hex');
    await owner.query(`create role ${login} login password '${secret}'`);
    await owner.query(`grant ${role} to ${login}`);
    const url = new URL(base);
    url.username = login;
    url.password = secret;
    urls.push(url.href);
  }
  env.APP_DB.connectionString = urls[0];
  env.AUTH_DB.connectionString = urls[1];
  const hash = await bcrypt.hash(password, 10);
  for (const [index, id] of users.entries()) {
    await owner.query('insert into app_users(id,email,name,"emailVerified","createdAt","updatedAt") values ($1,$2,$3,true,now(),now())',
      [id, `ntk-smoke-${index}@example.test`, `Fixture ${index}`]);
    await owner.query(`insert into app_auth_accounts(id,"accountId","providerId","userId",password,"createdAt","updatedAt")
      values ($1,$2::text,'credential',$2::text::uuid,$3,now(),now())`, [randomUUID(), id, hash]);
  }
  const send = (path: string, { method = 'GET', body, cookie, bearer, extra }: {
    method?: string; body?: unknown; cookie?: string; bearer?: string; extra?: HeadersInit;
  } = {}) => {
    const headers = new Headers(extra);
    headers.set('Origin', bearer ? 'app://chitieu' : appUrl);
    if (!headers.has('CF-Connecting-IP')) headers.set('CF-Connecting-IP', '192.0.2.10');
    if (cookie) headers.set('Cookie', cookie);
    if (bearer) {
      headers.set('Authorization', 'Bearer ' + bearer);
      headers.set('X-Chitieu-Desktop', '1');
    }
    if (body !== undefined) headers.set('Content-Type', 'application/json');
    return worker.fetch(new Request(appUrl + path, {
      method, headers, body: body === undefined ? undefined : JSON.stringify(body),
    }), env);
  };
  const login = (index: number, attemptPassword = password, ip = '192.0.2.10') => send('/api/auth/sign-in/email', {
    method: 'POST', body: { email: `ntk-smoke-${index}@example.test`, password: attemptPassword },
    extra: { 'CF-Connecting-IP': ip },
  });
  const cookies = [];
  for (let i = 0; i < users.length; i++) {
    const res = await login(i);
    assert.equal(res.status, 200, 'bcrypt login');
    assert(!res.headers.has('set-auth-token'));
    const payload = await res.json();
    assert.equal(payload.user.id, users[i]);
    assert.equal(payload.token, undefined);
    const cookie = res.headers.getSetCookie().map(value => value.split(';')[0]).join('; ');
    assert(cookie);
    cookies.push(cookie);
    const bootstrap = await send('/api/v1/rpc/bootstrap_user_data', {
      method: 'POST', body: {}, cookie, extra: { Accept: 'application/vnd.pgrst.object+json' },
    });
    assert.equal(bootstrap.status, 200, JSON.stringify(await bootstrap.clone().json()));
    assert.equal((await bootstrap.json()).id, users[i]);
  }
  const categories = await send('/api/v1/categories?select=*&order=created_at.asc', { cookie: cookies[0] });
  const [category] = await categories.json();
  assert.equal(category.user_id, users[0]);
  const id = randomUUID();
  const args = {
    p_expense_id: id, p_amount: 43000, p_category_id: category.id,
    p_date: '2026-12-01', p_timestamp: 1796094000000, p_note: 'Fixture',
  };
  for (let i = 0; i < 2; i++) {
    const sync = await send('/api/v1/rpc/sync_offline_expense_draft', { method: 'POST', body: args, cookie: cookies[0] });
    assert.equal(sync.status, 200);
    assert.equal((await sync.json()).status, 'saved');
  }
  const mine = await send('/api/v1/expenses?select=*&id=eq.' + id, { cookie: cookies[0] });
  assert.equal((await mine.json()).length, 1);
  const inaccessible = await send('/api/v1/expenses?select=*&id=eq.' + id, { cookie: cookies[1] });
  assert.deepEqual(await inaccessible.json(), []);
  const unauthorized = await send('/api/v1/expenses?select=*');
  assert.equal(unauthorized.status, 401);

  const desktopLogin = await worker.fetch(new Request(appUrl + '/api/auth/sign-in/email', {
    method: 'POST', headers: {
      Origin: 'app://chitieu', 'X-Chitieu-Desktop': '1', 'Content-Type': 'application/json', 'CF-Connecting-IP': '192.0.2.11',
    },
    body: JSON.stringify({ email: 'ntk-smoke-0@example.test', password }),
  }), env);
  assert.equal(desktopLogin.status, 200);
  const token = desktopLogin.headers.get('set-auth-token');
  assert(token);
  assert(!desktopLogin.headers.has('set-cookie'));
  const desktopRead = await send('/api/v1/expenses?select=id&id=eq.' + id, { bearer: token });
  assert.deepEqual(await desktopRead.json(), [{ id }]);

  const signup = await send('/api/auth/sign-up/email', { method: 'POST', body: {
    email: signupEmail, name: 'Email Fixture', password, callbackURL: appUrl + '/login',
  } });
  assert.equal(signup.status, 200, 'signup must accept a configured Brevo sender');
  const verification = messages.shift();
  assert.deepEqual(verification?.to, [{ email: signupEmail }]);
  assert.equal(verification?.subject, 'Xác nhận email Chi Tiêu NTK');
  const verificationLink = new URL(verification!.textContent.split('\n\n')[1]);
  assert.equal(verificationLink.origin, appUrl);
  assert.equal((await send(verificationLink.pathname + verificationLink.search)).status, 302);
  const verified = await owner.query('select "emailVerified" from app_users where email = $1', [signupEmail]);
  assert.equal(verified.rows[0].emailVerified, true);

  const reset = await send('/api/auth/request-password-reset', { method: 'POST', body: {
    email: 'ntk-smoke-0@example.test', redirectTo: appUrl + '/reset-password',
  } });
  assert.equal(reset.status, 200);
  const recovery = messages.shift();
  assert.deepEqual(recovery?.to, [{ email: 'ntk-smoke-0@example.test' }]);
  assert.equal(recovery?.subject, 'Đặt lại mật khẩu Chi Tiêu NTK');
  const resetLink = new URL(recovery!.textContent.split('\n\n')[1]);
  assert.equal(resetLink.origin, appUrl);
  const resetRedirect = await send(resetLink.pathname + resetLink.search);
  assert.equal(resetRedirect.status, 302);
  const resetToken = new URL(resetRedirect.headers.get('location')!, appUrl).searchParams.get('token');
  assert(resetToken);
  const newPassword = 'new-fixture-password';
  const changed = await send('/api/auth/reset-password', { method: 'POST', body: { token: resetToken, newPassword } });
  assert.equal(changed.status, 200);
  assert.equal((await login(0, password, '192.0.2.12')).status, 401);
  assert.equal((await send('/api/v1/expenses?select=id', { cookie: cookies[0] })).status, 401);
  assert.equal((await login(0, newPassword, '192.0.2.12')).status, 200);

  env.MAINTENANCE_MODE = 'on';
  const denied = await send('/api/v1/rpc/discard_offline_expense_draft', {
    method: 'POST', body: { p_expense_id: id }, cookie: cookies[0],
  });
  assert.equal(denied.status, 503);
  const shell = await send('/reports');
  assert.match(shell.headers.get('content-security-policy') || '', /script-src 'self' 'sha256-/);
  console.log('Cloudflare API + Postgres: bcrypt, cookies, desktop bearer, RLS, draft deduplication, Brevo verification and password reset, maintenance, and SPA CSP passed.');
} finally {
  globalThis.fetch = providerFetch;
  await owner.query('delete from public.app_users where email = $1', [signupEmail]);
  await owner.query('delete from public.app_users where id = any($1::uuid[])', [users]);
  await owner.query('delete from public.app_auth_rate_limits');
  for (const [login] of roles) await owner.query('drop role if exists ' + login);
  await owner.end();
}
