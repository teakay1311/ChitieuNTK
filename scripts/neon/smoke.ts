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
const env = {
  APP_URL: appUrl,
  AUTH_SECRET: randomBytes(32).toString('hex'),
  MAINTENANCE_MODE: 'off',
  APP_DB: { connectionString: '' },
  AUTH_DB: { connectionString: '' },
  ASSETS: { fetch: async () => new Response('<html><script>globalThis.loaded = true;</script></html>') },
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
  const login = (index: number) => send('/api/auth/sign-in/email', {
    method: 'POST', body: { email: `ntk-smoke-${index}@example.test`, password },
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
    method: 'POST', headers: { Origin: 'app://chitieu', 'X-Chitieu-Desktop': '1', 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: 'ntk-smoke-0@example.test', password }),
  }), env);
  assert.equal(desktopLogin.status, 200);
  const token = desktopLogin.headers.get('set-auth-token');
  assert(token);
  assert(!desktopLogin.headers.has('set-cookie'));
  const desktopRead = await send('/api/v1/expenses?select=id&id=eq.' + id, { bearer: token });
  assert.deepEqual(await desktopRead.json(), [{ id }]);

  env.MAINTENANCE_MODE = 'on';
  const denied = await send('/api/v1/rpc/discard_offline_expense_draft', {
    method: 'POST', body: { p_expense_id: id }, cookie: cookies[0],
  });
  assert.equal(denied.status, 503);
  const shell = await send('/reports');
  assert.match(shell.headers.get('content-security-policy') || '', /script-src 'self' 'sha256-/);
  console.log('Cloudflare API + Postgres: bcrypt, cookies, desktop bearer, RLS, draft deduplication, maintenance, and SPA CSP passed.');
} finally {
  await owner.query('delete from public.app_users where id = any($1::uuid[])', [users]);
  await owner.query('delete from public.app_auth_rate_limits');
  for (const [login] of roles) await owner.query('drop role if exists ' + login);
  await owner.end();
}
