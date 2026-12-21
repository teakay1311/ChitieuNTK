// @vitest-environment node
import { afterEach, describe, expect, it, vi } from 'vitest';
import { resolveSchemaTarget, verifyAppSchema } from './schema-preflight.mjs';

const hyperdriveId = 'a'.repeat(32);
const account = 'b'.repeat(32);
const direct = 'ep-fixture.ap-southeast-1.aws.neon.tech';
const pooled = 'ep-fixture-pooler.ap-southeast-1.aws.neon.tech';
const wrong = 'ep-other.ap-southeast-1.aws.neon.tech';
const database = 'chitieu';
const appRole = 'QA_App_Login';
const connectionUrl = (host, db = database) => `postgresql://reader:qa-password@${host}/${db}?sslmode=require`;
const env = {
  CLOUDFLARE_ACCOUNT_ID: account,
  CLOUDFLARE_API_TOKEN: 'cloudflare-fixture',
  NTK_NEON_PROJECT_ID: 'chitieu-1234',
  NTK_NEON_BRANCH_ID: 'br-approved',
  NTK_NEON_API_KEY: 'neon-fixture',
  NTK_SCHEMA_CHECK_DATABASE_URL: connectionUrl(direct),
};

function stubMetadata(origin = {}, { neonFailure, project = env.NTK_NEON_PROJECT_ID } = {}) {
  const cloudflareURL = `https://api.cloudflare.com/client/v4/accounts/${account}/hyperdrive/configs/${hyperdriveId}`;
  const neonURL = 'https://console.neon.tech/api/v2/projects/chitieu-1234/branches/br-approved/endpoints';
  const fetch = vi.fn(async (url, options) => {
    expect(options.redirect).toBe('error');
    expect(options.signal).toBeInstanceOf(AbortSignal);
    if (url === cloudflareURL) {
      expect(options.headers.Authorization).toBe('Bearer cloudflare-fixture');
      return Response.json({
        success: true, result: { id: hyperdriveId, origin: { host: pooled, database, user: appRole, ...origin } },
      });
    }
    expect(url).toBe(neonURL);
    expect(options.headers.Authorization).toBe('Bearer neon-fixture');
    if (neonFailure) throw neonFailure;
    return Response.json({ endpoints: [{ id: 'ep-fixture', host: direct, project_id: project, branch_id: 'br-approved' }] });
  });
  vi.stubGlobal('fetch', fetch);
  return fetch;
}

afterEach(() => vi.unstubAllGlobals());

describe('deploy APP_DB identity', () => {
  it('accepts direct and pooled hostnames of the same verified endpoint', async () => {
    stubMetadata();
    await expect(resolveSchemaTarget(env, hyperdriveId)).resolves.toMatchObject({
      connection: { host: direct, port: 5432, database, user: 'reader', ssl: { rejectUnauthorized: true } },
      appRole,
    });
  });

  it.each([undefined, '   '])('rejects missing APP_DB login metadata (%j)', async user => {
    stubMetadata({ user });
    await expect(resolveSchemaTarget(env, hyperdriveId)).rejects.toThrow('Missing APP_DB login role');
  });

  it.each([pooled, wrong])('rejects a reader on another branch even with the same database name (%s)', async origin => {
    stubMetadata({ host: origin });
    await expect(resolveSchemaTarget({ ...env, NTK_SCHEMA_CHECK_DATABASE_URL: connectionUrl(wrong) }, hyperdriveId))
      .rejects.toThrow('must match the same endpoint');
  });

  it.each([{ database: 'other' }, { port: 5433 }])('rejects database or port differences (%j)', async origin => {
    stubMetadata(origin);
    await expect(resolveSchemaTarget(env, hyperdriveId)).rejects.toThrow('must match the same endpoint');
  });

  it('rejects an endpoint whose metadata reports a different project', async () => {
    stubMetadata({}, { project: 'wrong-project' });
    await expect(resolveSchemaTarget(env, hyperdriveId)).rejects.toThrow('must match the same endpoint');
  });

  it('rejects missing configuration without requesting metadata', async () => {
    const fetch = stubMetadata();
    await expect(resolveSchemaTarget({ ...env, NTK_NEON_API_KEY: '' }, hyperdriveId)).rejects.toThrow('Missing NTK_NEON_API_KEY');
    expect(fetch).not.toHaveBeenCalled();
  });

  it('reports metadata timeout without exposing provider details', async () => {
    stubMetadata({}, { neonFailure: new DOMException('Synthetic provider diagnostics', 'TimeoutError') });
    await expect(resolveSchemaTarget(env, hyperdriveId)).rejects.toThrow(/^Cannot read Neon branch endpoint metadata\./);
  });
});

describe('deploy APP_DB catalog contracts', () => {
  it('rejects the Hyperdrive role when it cannot take the authenticated role', async () => {
    const client = { query: vi.fn().mockResolvedValue({ rows: [{ database, can_set_authenticated: false }] }) };
    await expect(verifyAppSchema(client, database, appRole)).rejects.toThrow('be allowed to SET ROLE authenticated');
    expect(client.query).toHaveBeenCalledExactlyOnceWith(expect.stringContaining('pg_catalog.pg_has_role'), [appRole]);
  });

  it('rejects strict function declarations with the function name in the diagnostic', async () => {
    const client = { query: vi.fn()
      .mockResolvedValueOnce({ rows: [{ database, can_set_authenticated: true }] })
      .mockResolvedValueOnce({ rows: [{ strict: true }] }) };
    await expect(verifyAppSchema(client, database, appRole))
      .rejects.toThrow('sync_offline_expense_draft: expected CALLED ON NULL INPUT');
  });
});
