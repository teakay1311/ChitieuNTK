// Companion to smoke.ts. Use a fresh loopback Postgres instance with extensions available.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { readdir, readFile } from 'node:fs/promises';
import bcrypt from 'bcryptjs';
import { Client } from 'pg';

const adminUrl = new URL(process.env.NTK_TARGET_DATABASE_URL ?? '');
if (!['127.0.0.1', 'localhost'].includes(adminUrl.hostname)) throw new Error('Only loopback databases are allowed.');
const suffix = randomUUID().replaceAll('-', '').slice(0, 12);
const sourceName = 'ntk_fixture_source_' + suffix;
const targetName = 'ntk_fixture_target_' + suffix;
const urls = [sourceName, targetName].map(db => {
  const url = new URL(adminUrl);
  url.pathname = '/' + db;
  return url.href;
});
const admin = new Client({ connectionString: adminUrl.href });
const source = new Client({ connectionString: urls[0] });
await admin.connect();
try {
  await admin.query('create database ' + sourceName);
  await admin.query('create database ' + targetName);
  await source.connect();
  await source.query(`
    create schema auth;
    create schema storage;
    create schema cron;
    create schema extensions;
    create extension pgcrypto with schema extensions;
    create table auth.users(id uuid primary key, email text, encrypted_password text, email_confirmed_at timestamptz,
      created_at timestamptz, updated_at timestamptz, is_anonymous boolean default false, banned_until timestamptz,
      last_sign_in_at timestamptz);
    create table auth.identities(provider text);
    create table auth.mfa_factors(status text);
    create table storage.objects(id uuid);
    create table cron.job(jobid bigint primary key, jobname text, active boolean);
    create function cron.alter_job(job_id bigint, active boolean) returns void language sql
      as $$ update cron.job set active = $2 where jobid = $1 $$;
    create function auth.jwt() returns jsonb language sql stable as $$
      select coalesce(nullif(current_setting('request.jwt.claims',true),'')::jsonb,'{}') $$;
    create function auth.uid() returns uuid language sql stable as $$select nullif(auth.jwt()->>'sub','')::uuid $$;
    insert into cron.job values (1,'category-suggestions-v3-retention',true);
  `);
  const directory = new URL('../../supabase/migrations/', import.meta.url);
  for (const filename of (await readdir(directory)).filter(name => name.endsWith('.sql')).sort()) {
    await source.query(await readFile(new URL(filename, directory), 'utf8'));
  }
  const userId = randomUUID();
  const categoryId = randomUUID();
  const expenseId = randomUUID();
  const hash = await bcrypt.hash('legacy-rehearsal-fixture', 10);
  await source.query('insert into auth.users(id,email,encrypted_password,email_confirmed_at,created_at,updated_at) values ($1,$2,$3,now(),now(),now())',
    [userId, 'ntk-migration@example.test', hash]);
  await source.query("insert into categories(id,user_id,name,icon,color) values($1,$2,'Ăn uống','food','#000000')", [categoryId, userId]);
  await source.query('insert into profiles(id,email,default_expense_category_id,monthly_budget) values($1,$2,$3,1000000)', [
    userId, 'ntk-migration@example.test', categoryId,
  ]);
  await source.query(`insert into expenses(id,user_id,category_id,amount,date,timestamp,note) values
    ($1,$2,$3,45000,current_date,1,'Chi phí thử')`, [expenseId, userId, categoryId]);

  await source.query(await readFile(new URL('./source-freeze.sql', import.meta.url), 'utf8'));
  await assert.rejects(source.query('update expenses set amount=1 where id=$1', [expenseId]), /CHITIEU_MAINTENANCE/);
  await assert.rejects(source.query("update auth.users set email='other@example.test' where id=$1", [userId]), /CHITIEU_MAINTENANCE/);
  await source.query('update auth.users set last_sign_in_at=now() where id=$1', [userId]);
  assert.equal((await source.query('select active from cron.job')).rows[0].active, false);
  const env = { ...process.env, NTK_TARGET_DATABASE_URL: urls[1], NTK_SOURCE_DATABASE_URL: urls[0] };
  for (const args of [['scripts/neon/setup.ts'], ['scripts/neon/transfer.ts', '--apply']]) {
    execFileSync(process.execPath, ['--import', 'tsx', ...args], { env, stdio: 'inherit' });
  }
  await source.query(await readFile(new URL('./source-unfreeze.sql', import.meta.url), 'utf8'));
  await source.query('update expenses set amount=46000 where id=$1', [expenseId]);
  assert.equal((await source.query('select active from cron.job')).rows[0].active, true);
  console.log('Source freeze/unfreeze, full account and row transfer, and integrity checks passed.');
} finally {
  await source.end();
  for (const name of [sourceName, targetName]) await admin.query('drop database if exists ' + name);
  await admin.end();
}
