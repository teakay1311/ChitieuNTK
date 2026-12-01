-- Run on the Supabase source only after exercising both freeze scripts in staging.
begin;
set local lock_timeout = '5s';

create schema ntk_cutover;
revoke all on schema ntk_cutover from public;

create function ntk_cutover.reject_write() returns trigger
language plpgsql set search_path = pg_catalog as $$
begin
  raise exception 'CHITIEU_MAINTENANCE' using errcode = '55000';
end;
$$;
revoke all on function ntk_cutover.reject_write() from public;

do $freeze$
declare item text;
begin
  foreach item in array array[
    'categories', 'profiles', 'expense_imports', 'expenses', 'offline_expense_discards',
    'category_suggestion_aliases', 'category_suggestion_feedback', 'category_suggestion_signal_stats',
    'category_suggestion_outcomes', 'app_feature_flags', 'category_suggestion_model_state', 'category_suggestion_proposals'
  ] loop
    execute format('create trigger ntk_cutover_write_guard before insert or update or delete or truncate on public.%I for each statement execute function ntk_cutover.reject_write()', item);
  end loop;
end
$freeze$;

create trigger ntk_cutover_auth_guard
before insert or delete on auth.users for each row execute function ntk_cutover.reject_write();
create trigger ntk_cutover_auth_update_guard
before update on auth.users for each row
when ((old.id, old.email, old.encrypted_password, old.email_confirmed_at, old.is_anonymous, old.banned_until)
   is distinct from (new.id, new.email, new.encrypted_password, new.email_confirmed_at, new.is_anonymous, new.banned_until))
execute function ntk_cutover.reject_write();

create table ntk_cutover.paused_cron (jobid bigint primary key);
insert into ntk_cutover.paused_cron
  select jobid from cron.job
  where active and jobname in ('category-suggestions-v3-retention','purge-category-suggestion-outcomes-v2');
select cron.alter_job(jobid, active => false) from ntk_cutover.paused_cron;
commit;
