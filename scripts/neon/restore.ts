// Restore an encrypted backup into a fresh database initialized by setup.ts.
import { spawnSync, execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { Client } from 'pg';
import { tables } from './schema';

const [archive, checksum, identity] = process.argv.slice(2);
if (!archive || !/^[a-f0-9]{64}$/.test(checksum ?? '') || !identity) {
  throw new Error('Usage: restore.ts <encrypted-dump> <sha256> <age-identity-file>');
}
const url = new URL(process.env.NTK_RESTORE_DATABASE_URL ?? '');
if (url.protocol !== 'postgresql:' || !/^chitieu_restore_[a-z0-9_]+$/.test(url.pathname.slice(1))) {
  throw new Error('Use a dedicated database named chitieu_restore_* on a recovery branch.');
}
const hash = createHash('sha256');
for await (const chunk of createReadStream(archive)) hash.update(chunk);
if (hash.digest('hex') !== checksum) throw new Error('Encrypted backup checksum mismatch.');

const target = new Client({ connectionString: url.href });
const temporary = await mkdtemp(path.join(tmpdir(), 'chitieu-restore-'));
try {
  await target.connect();
  const { rows } = await target.query(`
    select count(*) as accounts, (select count(*) from public.expenses) as expenses from public.app_users
  `);
  if (rows[0].accounts !== '0' || rows[0].expenses !== '0') {
    throw new Error('Recovery target already contains data.');
  }
  const data = path.join(temporary, 'data.dump');
  const selected = path.join(temporary, 'tables.list');
  const decrypted = spawnSync('age', ['-d', '-i', identity, '-o', data, archive], { stdio: 'ignore' });
  if (decrypted.status !== 0) throw new Error('Age decryption failed.');
  const toc = execFileSync('pg_restore', ['--list', data], { encoding: 'utf8' });
  const order = ['app_users', 'app_auth_accounts', ...tables];
  const entries = order.map(table => {
    const line = toc.split('\n').find(entry => entry.includes(' TABLE DATA public ' + table + ' '));
    if (!line) throw new Error('Backup does not contain required table ' + table);
    return line;
  });
  await writeFile(selected, entries.join('\n') + '\n', { mode: 0o600 });
  const dump = execFileSync('pg_restore', ['--data-only', '--file=-', '--use-list', selected, '--no-owner', data], {
    encoding: 'utf8', maxBuffer: 64 * 1024 * 1024,
  });
  const before = tables.map(table => 'alter table public.' + table + ' disable trigger user;').join('\n');
  const after = tables.map(table => 'alter table public.' + table + ' enable trigger user;').join('\n');
  const loopback = ['localhost', '127.0.0.1'].includes(url.hostname);
  const conn = {
    PGHOST: url.hostname,
    PGPORT: url.port || '5432',
    PGUSER: decodeURIComponent(url.username),
    PGPASSWORD: decodeURIComponent(url.password),
    PGDATABASE: decodeURIComponent(url.pathname.slice(1)),
    ...(loopback ? { PGSSLMODE: 'disable' } : { PGSSLMODE: 'verify-full', PGSSLROOTCERT: 'system' }),
  };
  const sql = [
    'begin;', before, 'delete from public.app_feature_flags;',
    dump, after, 'select public.purge_expired_category_suggestion_state_v3();', 'commit;',
  ].join('\n');
  const restores = spawnSync('psql', ['-X', '-q', '-v', 'ON_ERROR_STOP=1'], {
    env: { PATH: process.env.PATH, ...conn }, input: sql,
    stdio: ['pipe', 'ignore', loopback ? 'inherit' : 'ignore'],
  });
  if (restores.status !== 0) throw new Error('Atomic restore failed; see database logs for SQLSTATE.');
  const verified = await target.query(`
    select (select count(*) from public.app_users) as accounts, (select count(*) from public.expenses) as expenses,
      (select count(*) from public.app_auth_sessions) as sessions
  `);
  console.log(JSON.stringify(verified.rows[0]));
} finally {
  await target.end();
  await rm(temporary, { recursive: true, force: true });
}
