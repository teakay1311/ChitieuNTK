import { readFile, readdir } from 'node:fs/promises';

export const tables = [
  'categories', 'profiles', 'expense_imports', 'expenses', 'offline_expense_discards',
  'category_suggestion_aliases', 'category_suggestion_feedback', 'category_suggestion_signal_stats',
  'category_suggestion_outcomes', 'app_feature_flags', 'category_suggestion_model_state', 'category_suggestion_proposals',
] as const;

const migrations = new URL('../../supabase/migrations/', import.meta.url);

export async function appSchema() {
  const names = (await readdir(migrations)).filter(name => name.endsWith('.sql')).sort();
  const migrationsSql = [];
  for (const name of names) {
    const sql = await readFile(new URL(name, migrations), 'utf8');
    const compatible = sql.replace(/do \$\$\n[\s\S]*?end \$\$;/gi, block =>
      block.includes('supabase_realtime') ? '' : block);
    if (compatible.includes('supabase_realtime')) throw new Error('Unexpected Supabase publication statement');
    migrationsSql.push(compatible.replaceAll('auth.users', 'public.app_users').replace(
      'create extension if not exists pgcrypto;', 'create schema if not exists extensions;\ncreate extension if not exists pgcrypto with schema extensions;',
    ));
  }
  return migrationsSql;
}

export const roleSetup = String.raw`
do $roles$
declare role_name text;
begin
  foreach role_name in array array['anon','authenticated','ntk_api','ntk_auth','ntk_maintenance','ntk_backup'] loop
    if not exists (select 1 from pg_roles where rolname=role_name) then
      execute format('create role %I nologin', role_name);
    end if;
  end loop;
end $roles$;
grant authenticated to ntk_api;
revoke create on schema public from public;
create schema auth;
revoke all on schema auth from public;
grant usage on schema auth to authenticated;
create function auth.jwt() returns jsonb language sql stable
set search_path = pg_catalog as $$
  select coalesce(nullif(current_setting('request.jwt.claims',true),'')::jsonb, '{}'::jsonb);
$$;
create function auth.uid() returns uuid language sql stable
set search_path = pg_catalog as $$
  select nullif(auth.jwt()->>'sub','')::uuid;
$$;
revoke all on function auth.uid(), auth.jwt() from public;
grant execute on function auth.uid(), auth.jwt() to authenticated;
alter default privileges in schema public revoke execute on functions from public;
grant usage on schema public to authenticated, ntk_auth, ntk_maintenance, ntk_backup;
`;
export const permissions = String.raw`
grant select on public.profiles to authenticated;
grant select, insert, update, delete on public.categories, public.expenses to authenticated;
grant select, insert, update on public.expense_imports to authenticated;
grant select, insert on public.offline_expense_discards to authenticated;
grant usage on schema extensions to authenticated;
grant select, insert, update, delete on public.app_users, public.app_auth_accounts,
  public.app_auth_sessions, public.app_auth_verifications, public.app_auth_rate_limits to ntk_auth;
grant select on public.app_users, public.app_auth_accounts to ntk_backup;
grant execute on function public.purge_expired_category_suggestion_state_v3() to ntk_maintenance;
` + tables.map(table => `
grant select on public.${table} to ntk_backup;
create policy ntk_backup_read on public.${table} for select to ntk_backup using (true);
`).join('\n');
