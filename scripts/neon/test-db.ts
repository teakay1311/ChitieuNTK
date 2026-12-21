import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { readdir, readFile } from 'node:fs/promises';
import { Client } from 'pg';
import { rehearseRepair } from './repair-rehearsal';
import { rehearseConcurrency } from './concurrency-rehearsal';
import { rehearsePreflight } from './preflight-rehearsal';

const adminUrl = new URL(process.env.NTK_TARGET_DATABASE_URL ?? 'postgresql://postgres@127.0.0.1:5432/postgres');
if (!['127.0.0.1', 'localhost', '[::1]'].includes(adminUrl.hostname)
  || [...adminUrl.searchParams.keys()].some(key => key !== 'sslmode')
  || !['postgres:', 'postgresql:'].includes(adminUrl.protocol)) {
  throw new Error('test:db requires a loopback PostgreSQL QA server.');
}

const database = 'ntk_test_' + randomUUID().replaceAll('-', '');
const testUrl = new URL(adminUrl);
testUrl.pathname = '/' + database;
const admin = new Client({ connectionString: adminUrl.href });
const client = new Client({ connectionString: testUrl.href });
const testDir = new URL('../../db/tests/', import.meta.url);
let created = false;
let connected = false;

await admin.connect();
try {
  const version = await admin.query<{ version: number }>("select current_setting('server_version_num')::int as version");
  const major = Math.floor(version.rows[0].version / 10_000);
  if (major !== 17) throw new Error('test:db requires PostgreSQL 17.');
  await admin.query('create database ' + database);
  created = true;
  execFileSync(process.execPath, ['--import', 'tsx', 'scripts/neon/setup.ts'], {
    env: { ...process.env, NTK_TARGET_DATABASE_URL: testUrl.href },
    stdio: 'inherit',
  });
  await client.connect();
  connected = true;
  await client.query('create extension if not exists pgtap');
  const names = (await readdir(testDir)).filter(name => name.endsWith('.test.sql')).sort();
  if (!names.length) throw new Error('No pgTAP test files found.');

  let total = 0;
  let failed = false;
  for (const name of names) {
    const sql = await readFile(new URL(name, testDir), 'utf8');
    const results = [await client.query({ text: sql, rowMode: 'array' })].flat();
    const lines = results.flatMap(result => result.rows.flat())
      .filter((value): value is string => typeof value === 'string')
      .flatMap(value => value.split('\n'));
    const plans = lines.map(line => /^1\.\.(\d+)$/.exec(line)).filter(match => match !== null);
    const assertions = lines.map(line => /^(not ok|ok)\s+(\d+)\b/.exec(line)).filter(match => match !== null);
    console.log(name, ...lines.filter(line => /^(1\.\.|ok |not ok |# )/.test(line)).map(line => '\n' + line));
    if (plans.length !== 1 || Number(plans[0][1]) !== assertions.length || !assertions.length
      || assertions.some((match, index) => match[1] !== 'ok' || Number(match[2]) !== index + 1)
      || lines.some(line => /^Bail out!/.test(line))) {
      console.error(name + ' did not pass its TAP plan.');
      failed = true;
    }
    total += assertions.length;
  }
  if (failed) throw new Error('pgTAP failed.');
  await rehearseConcurrency(client, testUrl.href);
  await rehearseRepair(client, testUrl.href);
  await rehearsePreflight(client, database);
  console.log(`pgTAP passed ${total} assertions in ${names.length} files.`);
} finally {
  try {
    if (connected) await client.end();
    if (created) await admin.query('drop database ' + database);
  } finally {
    await admin.end();
  }
}
