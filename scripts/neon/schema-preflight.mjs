import { readFile } from 'node:fs/promises';
import pg from 'pg';

const draftMigration = '20261221020000_suggestion_and_save_integrity.sql';
const receiptMigration = '20261221030000_save_receipt_metadata.sql';
const draftArgs = 'p_expense_id uuid, p_amount numeric, p_category_id uuid, p_date date, p_timestamp bigint, p_note text';
const contracts = [
  ['sync_offline_expense_draft', draftArgs, 0, 'v', 'public', draftMigration],
  ['sync_offline_expense_draft_v2', draftArgs + ', p_suggestion_context jsonb', 1, 'v', 'pg_catalog, public, extensions', draftMigration],
  ['sync_offline_expense_draft_v3', draftArgs + ', p_suggestion_proposal_id uuid', 1, 'v', 'pg_catalog, public, extensions', draftMigration],
  ['get_expense_report_summary_v2', 'p_filter jsonb, p_time_bucket text', 0, 's', 'pg_catalog, public, extensions',
    '20261221000000_report_contract_validation.sql'],
  ['get_expense_report_page_v2', 'p_filter jsonb, p_sort text, p_page integer, p_page_size integer', 0, 's', 'pg_catalog, public, extensions',
    '20261221000000_report_contract_validation.sql'],
  ['get_category_suggestion_status_v3', '', 0, 's', 'pg_catalog, public, extensions',
    '20261221010000_read_only_suggestion_status.sql', true],
  ['save_expense_v2', draftArgs + ', p_suggestion_context jsonb', 1, 'v', 'pg_catalog, public, extensions', receiptMigration, true, 'public.expenses'],
  ['save_expense_v3', draftArgs + ', p_suggestion_proposal_id uuid', 1, 'v', 'pg_catalog, public, extensions', receiptMigration, true, 'public.expenses'],
  ['save_expenses_v2', 'p_expenses jsonb', 0, 'v', 'pg_catalog, public, extensions', draftMigration, false, 'public.expenses', true],
  ['save_expenses_v3', 'p_expenses jsonb', 0, 'v', 'pg_catalog, public, extensions', draftMigration, false, 'public.expenses', true],
  ['discard_offline_expense_draft', 'p_expense_id uuid', 0, 'v', 'public', draftMigration],
  ['commit_expense_import', 'p_operation_id uuid, p_content_hash text, p_file_name text, p_rows jsonb, p_resolution text', 0, 'v', 'public', draftMigration],
  ['merge_category', 'p_source_id uuid, p_target_id uuid', 0, 'v', 'public', draftMigration, false, 'public.categories'],
  ['category_suggestion_v2_expenses_after', '', 0, 'v', 'pg_catalog, public, extensions', draftMigration, true, 'trigger', false, true],
  ['category_suggestion_v2_apply_signal', 'p_user_id uuid, p_category_id uuid, p_expense_date date, p_kind text, p_key text, p_direction integer', 0, 'v', 'pg_catalog, public, extensions', draftMigration, true, 'void', false, true],
  ['category_suggestion_v3_record_outcome', 'p_expense public.expenses, p_proposal_id uuid', 0, 'v', 'pg_catalog, public, extensions', draftMigration, true, 'void', false, true],
  ['enforce_expense_discard_on_insert', '', 0, 'v', 'pg_catalog, public', draftMigration, false, 'trigger', false, true],
];

const timeout = 10_000;
const hostName = host => typeof host === 'string' ? host.toLowerCase() : '';
const normalizeBody = body => body.replaceAll('\r\n', '\n').trim();
class SchemaContractError extends Error {}

async function metadata(url, token, provider) {
  try {
    const response = await fetch(url, {
      headers: { Authorization: 'Bearer ' + token },
      redirect: 'error',
      signal: AbortSignal.timeout(timeout),
    });
    if (response.ok) return await response.json();
  } catch {
    // HTTP diagnostics can include connection details. Report the failed step only.
  }
  throw new Error('Cannot read ' + provider + ' metadata. Check the scope, permissions and connectivity.');
}

export async function resolveSchemaTarget(env, hyperdriveId) {
  const required = [
    'CLOUDFLARE_ACCOUNT_ID', 'CLOUDFLARE_API_TOKEN', 'NTK_NEON_PROJECT_ID', 'NTK_NEON_BRANCH_ID',
    'NTK_NEON_API_KEY', 'NTK_SCHEMA_CHECK_DATABASE_URL',
  ];
  const missing = required.filter(key => !env[key]?.trim());
  if (missing.length) throw new Error('Missing ' + missing.join(', '));
  const account = env.CLOUDFLARE_ACCOUNT_ID;
  const project = env.NTK_NEON_PROJECT_ID;
  const branch = env.NTK_NEON_BRANCH_ID;
  if (!/^[a-f0-9]{32}$/.test(account) || !/^[a-f0-9]{32}$/.test(hyperdriveId)
    || !/^[a-z0-9-]+$/.test(project) || !/^br-[a-z0-9-]+$/.test(branch)) {
    throw new Error('Invalid Cloudflare account, Hyperdrive, Neon project or Neon branch ID.');
  }

  let connection;
  try {
    const url = new URL(env.NTK_SCHEMA_CHECK_DATABASE_URL);
    const database = decodeURIComponent(url.pathname.slice(1));
    const user = decodeURIComponent(url.username);
    const password = decodeURIComponent(url.password);
    if (!['postgres:', 'postgresql:'].includes(url.protocol) || !url.hostname || !user || !password
      || !database || database.includes('/') || url.hash
      || [...url.searchParams.keys()].some(key => !['sslmode', 'channel_binding'].includes(key))
      || url.searchParams.getAll('sslmode').some(value => !['require', 'verify-ca', 'verify-full'].includes(value))
      || url.searchParams.getAll('channel_binding').some(value => value !== 'require')) {
      throw new Error();
    }
    const port = Number(url.port || 5432);
    if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error();
    connection = {
      host: hostName(url.hostname), port, database, user, password,
      ssl: { rejectUnauthorized: true }, enableChannelBinding: true,
      connectionTimeoutMillis: timeout, statement_timeout: timeout, query_timeout: timeout,
    };
  } catch {
    throw new Error('Invalid NTK_SCHEMA_CHECK_DATABASE_URL. Use a TLS PostgreSQL URL for the catalog reader.');
  }

  const [cloudflare, neon] = await Promise.all([
    metadata(`https://api.cloudflare.com/client/v4/accounts/${account}/hyperdrive/configs/${hyperdriveId}`,
      env.CLOUDFLARE_API_TOKEN, 'Cloudflare Hyperdrive'),
    metadata(`https://console.neon.tech/api/v2/projects/${project}/branches/${branch}/endpoints`,
      env.NTK_NEON_API_KEY, 'Neon branch endpoint'),
  ]);
  const origin = cloudflare?.result?.origin;
  if (cloudflare?.success !== true || cloudflare.result?.id !== hyperdriveId || !origin?.host || !origin.database
    || !Array.isArray(neon?.endpoints)) {
    throw new Error('Missing APP_DB origin or Neon endpoint metadata.');
  }
  if (typeof origin.user !== 'string' || !origin.user.trim()) {
    throw new Error('Missing APP_DB login role in Hyperdrive origin metadata.');
  }
  const matches = neon.endpoints.filter(endpoint => {
    const direct = hostName(endpoint?.host);
    const id = endpoint?.id;
    if (endpoint?.project_id !== project || endpoint.branch_id !== branch || typeof id !== 'string' || !/^ep-[a-z0-9-]+$/.test(id)
      || !direct.startsWith(id + '.')) return false;
    const hosts = [direct, id + '-pooler' + direct.slice(id.length)];
    return hosts.includes(hostName(origin.host)) && hosts.includes(connection.host);
  });
  if (matches.length !== 1 || connection.database !== origin.database || connection.port !== (origin.port ?? 5432)) {
    throw new Error('APP_DB and the schema connection must match the same endpoint, port and database on the configured Neon branch.');
  }
  return { connection, appRole: origin.user };
}

export async function verifyAppSchema(client, database, appRole) {
  const { rows: [identity] } = await client.query(`
    select pg_catalog.current_database() as database, exists (
      select 1
      from pg_catalog.pg_roles login_role
      cross join pg_catalog.pg_roles authenticated_role
      where login_role.rolname::text = $1 and login_role.rolcanlogin
        and authenticated_role.rolname = 'authenticated'
        and pg_catalog.pg_has_role(login_role.oid, authenticated_role.oid, 'SET')
    ) as can_set_authenticated
  `, [appRole]);
  if (identity?.database !== database) throw new SchemaContractError('PostgreSQL reported a different database.');
  if (!identity.can_set_authenticated) {
    throw new SchemaContractError('APP_DB origin role must exist, have LOGIN, and be allowed to SET ROLE authenticated.');
  }

  for (const [name, args, defaults, volatility, searchPath, migration, definer = false, returnType = 'jsonb', returnsSet = false, internal = false] of contracts) {
    const sql = await readFile(new URL('../../db/migrations/' + migration, import.meta.url), 'utf8');
    const expectedBody = sql.match(new RegExp(`create or replace function public\\.${name}\\([^)]*\\)[^$]*\\$\\$([\\s\\S]*?)\\$\\$;`, 'i'))?.[1];
    if (!expectedBody) throw new SchemaContractError('Missing the migration definition for ' + name + '.');
    const types = args ? args.split(', ').map(argument => argument.split(' ')[1]).join(', ') : '';
    const { rows: [actual] } = await client.query(`
      select p.prosrc as body, p.prosecdef as definer, p.proisstrict as strict, p.proconfig as config, p.pronargdefaults as defaults,
        p.provolatile as volatility, pg_catalog.pg_get_function_identity_arguments(p.oid) as arguments,
        p.prorettype = pg_catalog.to_regtype($2) as returns_expected, p.proretset as returns_set,
        pg_catalog.pg_get_expr(p.proargdefaults, 0) as default_values,
        pg_catalog.has_function_privilege('anon', p.oid, 'EXECUTE') as anonymous_executable,
        exists(select 1 from pg_catalog.aclexplode(coalesce(p.proacl, pg_catalog.acldefault('f',p.proowner))) acl
          where acl.grantee=0 and acl.privilege_type='EXECUTE') as public_executable,
        l.lanname as language,
        pg_catalog.has_schema_privilege('authenticated', p.pronamespace, 'USAGE')
          and pg_catalog.has_function_privilege('authenticated', p.oid, 'EXECUTE') as executable
      from pg_catalog.pg_proc p
      join pg_catalog.pg_language l on l.oid = p.prolang
      where p.oid = pg_catalog.to_regprocedure($1) and p.prokind = 'f'
    `, [`public.${name}(${types})`, returnType]);
    if (actual && actual.strict !== false) {
      throw new SchemaContractError(`Schema contract mismatch for ${name}: expected CALLED ON NULL INPUT. Check ${migration}.`);
    }
    if (!actual || actual.arguments?.replaceAll('public.', '') !== args.replaceAll('public.', '') || actual.defaults !== defaults || actual.volatility !== volatility
      || actual.language !== 'plpgsql' || !actual.returns_expected || actual.returns_set !== returnsSet
      || actual.default_values !== (defaults ? 'NULL::' + args.split(' ').at(-1) : null) || actual.definer !== definer
      || actual.config?.length !== 1 || actual.config[0] !== 'search_path=' + searchPath
      || actual.executable !== !internal || actual.anonymous_executable !== false || actual.public_executable !== false
      || normalizeBody(actual.body) !== normalizeBody(expectedBody)) {
      throw new SchemaContractError(`Schema contract mismatch for ${name}. Check ${migration} and the authenticated role grants.`);
    }
  }
  const { rows: [integrity] } = await client.query(`
    select count(*)=5 and bool_and(c.confdeltype=expected.action and a.attnotnull=expected.not_null
      and c.convalidated and not c.condeferrable) as valid
    from (values
      ('category_suggestion_aliases','category_id','c',true),
      ('category_suggestion_outcomes','suggested_category_id','n',false),
      ('category_suggestion_outcomes','chosen_category_id','n',false),
      ('expenses','category_id','r',false),
      ('profiles','default_expense_category_id','n',false)
    ) expected(table_name,column_name,action,not_null)
    join pg_catalog.pg_attribute a on a.attrelid=pg_catalog.to_regclass('public.'||expected.table_name)
      and a.attname=expected.column_name
    join pg_catalog.pg_constraint c on c.conrelid=a.attrelid and c.contype='f'
      and c.conkey=array[a.attnum]::smallint[] and c.confrelid='public.categories'::regclass
  `);
  if (!integrity?.valid) throw new SchemaContractError('Suggestion foreign-key contract mismatch. Check ' + draftMigration + '.');
  const { rows: [triggers] } = await client.query(`
    select count(*)=4 and bool_and(not t.tgisinternal and t.tgtype=expected.kind and t.tgenabled in ('O','A')
      and t.tgfoid=pg_catalog.to_regprocedure('public.'||expected.function_name||'()')
      and t.tgnargs=0 and t.tgqual is null
      and array(select a.attname::text from unnest(t.tgattr::smallint[]) col
        join pg_catalog.pg_attribute a on a.attrelid=t.tgrelid and a.attnum=col order by a.attname)=expected.columns) as valid
    from (values
      ('expenses_discard_guard',7,'enforce_expense_discard_on_insert',array[]::text[]),
      ('category_suggestion_v2_expenses_after',21,'category_suggestion_v2_expenses_after',array['category_id','date','deleted_at','note']),
      ('category_suggestion_v2_expenses_before',19,'category_suggestion_v2_expenses_before',array['category_id','date','deleted_at','note']),
      ('category_suggestion_v2_expenses_before_delete',11,'category_suggestion_v2_expenses_before',array[]::text[])
    ) expected(name,kind,function_name,columns)
    join pg_catalog.pg_trigger t on t.tgrelid='public.expenses'::regclass and t.tgname=expected.name
  `);
  if (!triggers?.valid) throw new SchemaContractError('Expense trigger contract mismatch. Check ' + draftMigration + '.');

}

export async function checkDeploymentSchema(hyperdriveId) {
  const { connection, appRole } = await resolveSchemaTarget(process.env, hyperdriveId);
  const client = new pg.Client(connection);
  let stage = 'Connect to the catalog';
  try {
    await client.connect();
    stage = 'Start a read-only catalog transaction';
    await client.query('begin read only');
    stage = 'Read the APP_DB role and function contracts';
    await verifyAppSchema(client, connection.database, appRole);
  } catch (error) {
    if (error instanceof SchemaContractError) throw error;
    throw new Error(stage + ' failed. Check the catalog reader connection and permissions.');
  } finally {
    await client.end().catch(() => {});
  }
}
