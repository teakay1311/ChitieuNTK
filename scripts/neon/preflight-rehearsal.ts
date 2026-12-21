import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import type { Client } from 'pg';
import { verifyAppSchema } from './schema-preflight.mjs';

// Called only by test:db, whose database is disposable and restricted to loopback.
export async function rehearsePreflight(client: Client, database: string) {
  const role = 'qa_catalog_' + randomUUID().replaceAll('-', '');
  await client.query('create role ' + role + ' login');
  await client.query('grant ntk_api to ' + role);
  let cases = 0;
  const check = async (label: string, change?: () => Promise<unknown>, expected?: string) => {
    await client.query('begin');
    try {
      if (change) await change();
      await client.query('set local role ' + role);
      if (change) await assert.rejects(() => verifyAppSchema(client, database, role), error =>
        error instanceof Error && error.message.includes(expected!), label);
      else await verifyAppSchema(client, database, role);
      cases++;
    } finally { await client.query('rollback'); }
  };
  try {
    await check('current schema passes with restricted role');
    const names = new Set<string>();
    for (const file of ['20261221000000_report_contract_validation.sql', '20261221010000_read_only_suggestion_status.sql', '20261221020000_suggestion_and_save_integrity.sql', '20261221030000_save_receipt_metadata.sql']) {
      const sql = await readFile(new URL('../../db/migrations/' + file, import.meta.url), 'utf8');
      for (const match of sql.matchAll(/create or replace function public\.(\w+)\(/gi)) names.add(match[1]);
    }
    assert.equal(names.size, 17);
    const definitions = new Map<string, { signature: string; definition: string; body: string }>();
    for (const name of names) {
      const { rows: [row] } = await client.query(`select p.oid::regprocedure::text as signature,
        pg_get_functiondef(p.oid) as definition, p.prosrc as body from pg_proc p
        where p.pronamespace='public'::regnamespace and p.proname=$1`, [name]);
      assert.ok(row, name); definitions.set(name, row);
      await check('body drift ' + name, () => client.query(row.definition.replace(row.body, () => row.body + '\n-- QA schema drift\n')), name);
    }
    const save = definitions.get('save_expense_v3')!;
    const old = await readFile(new URL('../../db/migrations/20260820000000_initial_schema_suggestion_v3.sql', import.meta.url), 'utf8');
    const oldSave = old.match(/create or replace function public\.save_expense_v3\([^$]+\$\$[\s\S]*?\$\$;/i)![0];
    await check('actual old shared save', () => client.query(oldSave), 'save_expense_v3');
    const previous = await readFile(new URL('../../db/migrations/20261221020000_suggestion_and_save_integrity.sql', import.meta.url), 'utf8');
    const previousSave = (version: number) => previous.match(new RegExp(`create or replace function public\\.save_expense_v${version}\\([^$]+\\$\\$[\\s\\S]*?\\$\\$;`, 'i'))![0];
    await check('both save bodies before F2', async () => {
      await client.query(previousSave(2)); await client.query(previousSave(3));
    }, 'save_expense_v2');
    await check('only V2 upgraded', () => client.query(previousSave(3)), 'save_expense_v3');
    await check('only V3 upgraded', () => client.query(previousSave(2)), 'save_expense_v2');
    await client.query('begin');
    try {
      const fingerprint = async () => {
        const data = [];
        for (const table of ['expenses', 'categories', 'category_suggestion_outcomes', 'category_suggestion_feedback', 'category_suggestion_signal_stats', 'category_suggestion_proposals']) {
          data.push((await client.query(`select coalesce(jsonb_agg(row order by row::text),'[]') as data from (select to_jsonb(t) as row from public.${table} t) s`)).rows[0].data);
        }
        const metadata = (await client.query(`select oid,proowner,proacl,prosecdef,proconfig,proargtypes::text,prorettype
          from pg_proc where pronamespace='public'::regnamespace and proname in ('save_expense_v2','save_expense_v3') order by proname`)).rows;
        return {data, metadata};
      };
      const before = await fingerprint();
      await client.query(previousSave(2)); await client.query(previousSave(3));
      await client.query(await readFile(new URL('../../db/migrations/20261221030000_save_receipt_metadata.sql', import.meta.url), 'utf8'));
      assert.deepEqual(await fingerprint(), before, 'F2 upgrade preserves business data, OIDs, signatures, owner, ACL and security settings');
      await client.query('set local role ' + role);
      await verifyAppSchema(client, database, role); cases++;
    } finally { await client.query('rollback'); }
    for (const clause of ['strict', 'stable', 'security invoker', 'set search_path=public']) {
      await check(clause, () => client.query('alter function ' + save.signature + ' ' + clause), 'save_expense_v3');
    }
    for (const grantee of ['anon', 'public']) {
      await check('RPC ACL ' + grantee, () => client.query('grant execute on function ' + save.signature + ' to ' + grantee), 'save_expense_v3');
    }
    const internal = definitions.get('category_suggestion_v3_record_outcome')!;
    await check('internal ACL', () => client.query('grant execute on function ' + internal.signature + ' to authenticated'), 'category_suggestion_v3_record_outcome');
    await check('changed default value', () => client.query(save.definition.replace(/DEFAULT NULL::uuid/i, 'DEFAULT gen_random_uuid()')), 'save_expense_v3');
    for (const [name, from, to, grant] of [
      ['get_category_suggestion_status_v3', 'RETURNS jsonb', 'RETURNS json', true],
      ['category_suggestion_v2_apply_signal', 'RETURNS void', 'RETURNS SETOF void', false],
    ] as const) {
      const definition = definitions.get(name)!;
      await check('return contract ' + name, async () => {
        await client.query('drop function ' + definition.signature);
        await client.query(definition.definition.replace(from, to));
        if (grant) await client.query('grant execute on function ' + definition.signature + ' to authenticated');
      }, name);
    }
    for (const trigger of ['expenses_discard_guard', 'category_suggestion_v2_expenses_after', 'category_suggestion_v2_expenses_before', 'category_suggestion_v2_expenses_before_delete']) {
      await check('disabled trigger ' + trigger, () => client.query('alter table public.expenses disable trigger ' + trigger), 'trigger contract');
    }
    await check('missing trigger', () => client.query('drop trigger expenses_discard_guard on public.expenses'), 'trigger contract');
    await check('wrong trigger binding', () => client.query(`drop trigger expenses_discard_guard on public.expenses;
      create trigger expenses_discard_guard before insert on public.expenses for each row execute function public.category_suggestion_v2_expenses_before()`), 'trigger contract');
    for (const [table, column, clause] of [
      ['category_suggestion_aliases', 'category_id', 'drop not null'],
      ['category_suggestion_outcomes', 'suggested_category_id', 'set not null'],
      ['category_suggestion_outcomes', 'chosen_category_id', 'set not null'],
      ['expenses', 'category_id', 'set not null'],
      ['profiles', 'default_expense_category_id', 'set not null'],
    ]) await check('nullability ' + table + '.' + column, async () => {
      // Remove nullable QA fixtures inside this rollback-only probe so DDL reaches the gate.
      if (clause === 'set not null') await client.query(`delete from public.${table} where ${column} is null`);
      await client.query(`alter table public.${table} alter column ${column} ${clause}`);
    }, 'foreign-key contract');
    await check('wrong FK action', () => client.query(`alter table public.category_suggestion_aliases
      drop constraint category_suggestion_aliases_category_id_fkey,
      add foreign key(category_id) references public.categories(id) on delete restrict`), 'foreign-key contract');
    await check('all probes rolled back');
    console.log(`R3/F2 preflight passed ${cases} catalog probes (17 bodies, old/partial F2 rejection, data-preserving upgrade, metadata/ACL/trigger/FK), restricted role, rollback.`);
  } finally { await client.query('drop role ' + role); }
}
