import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { mkdir, mkdtemp, rename, rm, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { pipeline } from 'node:stream/promises';

function required(name) {
  const value = process.env[name];
  if (!value) throw new Error(name + ' is required');
  return value;
}

function completed(child, label) {
  return new Promise((resolve, reject) => {
    child.once('error', reject);
    child.once('close', code => {
      if (code === 0) resolve();
      else reject(new Error(label + ' failed (exit ' + code + ')'));
    });
  });
}

const folder = path.resolve(required('NTK_BACKUP_OUTPUT_DIR'));
const connection = required('NTK_BACKUP_DATABASE_URL');
let database;
try {
  database = new URL(connection);
} catch {
  throw new Error('NTK_BACKUP_DATABASE_URL is not a valid URL.');
}
const recipient = required('NTK_BACKUP_AGE_RECIPIENT');
const localTest = process.argv.includes('--local-test');
const loopback = ['127.0.0.1', 'localhost'].includes(database.hostname);
if (!['postgresql:', 'postgres:'].includes(database.protocol) || !database.username || !database.pathname.slice(1)) {
  throw new Error('NTK_BACKUP_DATABASE_URL must be a PostgreSQL URL with a user and database.');
}
if (localTest !== loopback || (!loopback && !/^ep-[a-z0-9-]+\.[a-z0-9.-]+\.neon\.tech$/.test(database.hostname))) {
  throw new Error('Use a Neon endpoint, or a loopback fixture with --local-test.');
}
// Neon adds -pooler to the endpoint ID. pg_dump needs a direct connection.
const hostname = database.hostname.replace(/-pooler(?=\.)/, '');
if (!/^age1[0-9a-z]{58}$/.test(recipient)) throw new Error('Expected a public age recipient.');

await mkdir(folder, { recursive: true, mode: 0o700 });
const temporary = await mkdtemp(path.join(folder, '.backup-'));
try {
  const filename = 'chitieu-ntk.dump.age';
  const archive = path.join(temporary, filename);
  const dump = spawn('pg_dump', [
    '-Fc', '--enable-row-security', '--no-owner', '--schema=public', '--schema=auth', '--schema=extensions',
    '--exclude-table=public.app_auth_sessions', '--exclude-table=public.app_auth_verifications',
    '--exclude-table=public.app_auth_rate_limits',
  ], {
    env: {
      PATH: process.env.PATH,
      PGHOST: hostname,
      PGPORT: database.port || '5432',
      PGDATABASE: decodeURIComponent(database.pathname.slice(1)),
      PGUSER: decodeURIComponent(database.username),
      PGPASSWORD: decodeURIComponent(database.password),
      PGCONNECT_TIMEOUT: '15',
      ...(loopback ? { PGSSLMODE: 'disable' } : { PGSSLMODE: 'verify-full', PGSSLROOTCERT: 'system' }),
    },
    stdio: ['ignore', 'pipe', localTest ? 'inherit' : 'ignore'],
  });
  const age = spawn('age', ['--recipient', recipient, '--output', archive], { stdio: ['pipe', 'ignore', 'inherit'] });
  const piping = pipeline(dump.stdout, age.stdin).catch(error => { dump.kill(); throw error; });
  const results = await Promise.allSettled([completed(dump, 'PostgreSQL dump'), completed(age, 'Age encryption'), piping]);
  for (const result of results) if (result.status === 'rejected') throw result.reason;

  const { size } = await stat(archive);
  if (size === 0 || size > 10 * 1024 * 1024) {
    throw new Error('Encrypted backup exceeds the 10 MiB per-copy budget or is empty.');
  }
  const digest = createHash('sha256');
  for await (const bytes of createReadStream(archive)) digest.update(bytes);
  await rename(archive, path.join(folder, filename));
  await writeFile(path.join(folder, 'SHA256SUMS'), digest.digest('hex') + '  ' + filename + '\n', { mode: 0o600 });
  console.log('Prepared a verified checksum for an encrypted archive of ' + size + ' bytes.');
} finally {
  await rm(temporary, { recursive: true, force: true });
}
