import { createHash, randomUUID } from 'node:crypto';
import { Client } from 'pg';
import { tables } from './schema';

const { NTK_SOURCE_DATABASE_URL, NTK_TARGET_DATABASE_URL } = process.env;
if (!NTK_SOURCE_DATABASE_URL || !NTK_TARGET_DATABASE_URL) {
  throw new Error('Configure both NTK_SOURCE_DATABASE_URL and NTK_TARGET_DATABASE_URL.');
}
if (new URL(NTK_SOURCE_DATABASE_URL).host === new URL(NTK_TARGET_DATABASE_URL).host
  && new URL(NTK_SOURCE_DATABASE_URL).pathname === new URL(NTK_TARGET_DATABASE_URL).pathname) {
  throw new Error('Source and target must be different databases.');
}
const apply = process.argv.includes('--apply');
const source = new Client({ connectionString: NTK_SOURCE_DATABASE_URL });
const target = new Client({ connectionString: NTK_TARGET_DATABASE_URL });
const canonical = (rows: { row: string }[]) =>
  createHash('sha256').update(rows.map(item => item.row).join('\n')).digest('hex');
const readTable = (client: Client, table: (typeof tables)[number]) =>
  client.query<{ row: string }>(`
    select to_jsonb(data)::text as row from public.${table} as data
    order by to_jsonb(data)::text collate "C"
  `);

try {
  await source.connect();
  await target.connect();
  await source.query('begin isolation level repeatable read read only');
  await target.query('begin');
  const inventory = await source.query(`
    select to_regnamespace('ntk_cutover') is not null as frozen,
      (select count(*)::integer from storage.objects) as storage_objects,
      (select count(*)::integer from auth.identities where provider <> 'email') as external_identities,
      (select count(*)::integer from auth.mfa_factors where status = 'verified') as mfa
  `);
  const constraints = inventory.rows[0];
  if (constraints.storage_objects || constraints.external_identities || constraints.mfa) {
    throw new Error('Source contains Storage objects, OAuth identities, or verified MFA; transfer halted.');
  }
  if (apply && !constraints.frozen && process.env.NTK_SYNTHETIC_SOURCE !== '1') {
    throw new Error('Apply requires a frozen source or an explicitly isolated synthetic source.');
  }

  const { rows: users } = await source.query(`
    select id, email, encrypted_password as password, email_confirmed_at, created_at, updated_at,
      is_anonymous, banned_until from auth.users order by id
  `);
  if (users.some(user => !user.email || user.is_anonymous || user.banned_until
    || !/^\$2[ab]\$\d{2}\$[.\/a-zA-Z0-9]{53}$/.test(user.password ?? ''))
    || new Set(users.map(user => user.email.toLowerCase())).size !== users.length) {
    throw new Error('Source contains unsupported, suspended, or ambiguous accounts.');
  }
  if (apply) {
    const { rows } = await target.query('select count(*)::integer as count from public.app_users');
    if (rows[0].count !== 0) throw new Error('Target contains accounts. Use a fresh migration database.');
    for (const table of tables) {
      const where = table === 'app_feature_flags'
        ? " where key <> 'category_suggestions_v3' or enabled or updated_by is not null" : '';
      const { rows } = await target.query('select count(*)::integer as count from public.' + table + where);
      if (rows[0].count !== 0) throw new Error('Target contains data in ' + table);
    }
    for (const user of users) {
      await target.query(`insert into public.app_users (id, email, name, "emailVerified", "createdAt","updatedAt")
        values ($1,$2,$3,$4,$5,$6)`,
      [user.id, user.email.toLowerCase(), user.email.split('@')[0], Boolean(user.email_confirmed_at), user.created_at, user.updated_at || user.created_at]);
      await target.query(`insert into public.app_auth_accounts
        (id,"accountId","providerId","userId",password,"createdAt","updatedAt")
        values ($1,$2::text,'credential',$2::text::uuid,$3,$4,$4)`, [randomUUID(), user.id, user.password, user.updated_at || user.created_at]);
    }
    await target.query('delete from public.app_feature_flags');
  }

  for (const table of tables) {
    const { rows } = await readTable(source, table);
    if (table === 'app_feature_flags' && rows.some(item => JSON.parse(item.row).enabled)) {
      throw new Error('Source suggestion V3 is enabled; review its rollout before transferring.');
    }
    if (apply) {
      await target.query('alter table public.' + table + ' disable trigger user');
      // Keep this one statement so self-referencing category foreign keys remain valid.
      await target.query('insert into public.' + table
        + ' select * from jsonb_populate_recordset(null::public.' + table + ', $1::jsonb)',
      ['[' + rows.map(row => row.row).join(',') + ']']);
      await target.query('alter table public.' + table + ' enable trigger user');
      const copied = await readTable(target, table);
      if (copied.rows.length !== rows.length || canonical(copied.rows) !== canonical(rows)) {
        throw new Error('Row or checksum mismatch in ' + table);
      }
    }
    console.log(table + ' ' + rows.length + (apply ? ' verified' : ' ready'));
  }

  if (apply) {
    const { rows: mapped } = await target.query(`
      select u.id, u.email, u."emailVerified" as verified, a.password
      from public.app_users u join public.app_auth_accounts a on a."userId" = u.id and a."providerId" = 'credential'
      order by u.id
    `);
    if (mapped.length !== users.length || mapped.some((user, index) =>
      user.id !== users[index].id || user.email !== users[index].email.toLowerCase()
      || user.verified !== Boolean(users[index].email_confirmed_at) || user.password !== users[index].password)) {
      throw new Error('Account verification failed.');
    }
    await target.query('commit');
  }
  console.log(users.length + ' accounts ' + (apply ? 'verified' : 'ready'));
} catch (error) {
  await target.query('rollback').catch(() => {});
  const failure = error as { code?: string; message?: string };
  console.error(failure.code ? 'Transfer failed with PostgreSQL code ' + failure.code : failure.message);
  process.exitCode = 1;
} finally {
  await source.end();
  await target.end();
}
