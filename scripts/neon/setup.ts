import { randomBytes } from 'node:crypto';
import { getMigrations } from 'better-auth/db/migration';
import { Client, Pool } from 'pg';
import { authOptions } from '../../worker/auth';
import { appSchema, permissions, roleSetup } from './schema';

const connectionString = process.env.NTK_TARGET_DATABASE_URL;
if (!connectionString) throw new Error('Set NTK_TARGET_DATABASE_URL to a fresh target database.');
const pool = new Pool({ connectionString, max: 1 });
const owner = new Client({ connectionString });
await owner.connect();
try {
  const { rows } = await owner.query(`
    select current_database() as database,
      to_regnamespace('auth') is not null as has_auth,
      exists (select 1 from pg_tables where schemaname='public') as populated
  `);
  if (rows[0].populated || rows[0].has_auth) throw new Error('Target must be an empty Chi Tiêu NTK database (without Supabase Auth).');
  const migrations = await getMigrations(authOptions({
    APP_URL: 'https://chitieu.invalid',
    AUTH_SECRET: randomBytes(32).toString('hex'),
  }, pool));
  const authSql = await migrations.compileMigrations();
  const statements = [roleSetup, authSql, ...await appSchema(), permissions];
  if (process.argv.includes('--print-sql')) {
    console.log(JSON.stringify(statements));
  } else {
    await owner.query('begin');
    for (const sql of statements) await owner.query(sql);
    await owner.query('commit');
    console.log('Installed Better Auth, application schema, and restricted runtime roles.');
  }
} catch (error) {
  await owner.query('rollback').catch(() => {});
  throw error;
} finally {
  await owner.end();
  await pool.end();
}
