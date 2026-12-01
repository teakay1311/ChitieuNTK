-- Run only before Neon accepts writes. Restores the source guard and cron state.
begin;
set local lock_timeout = '5s';

do $unfreeze$
declare item text;
begin
  foreach item in array array[
    'categories', 'profiles', 'expense_imports', 'expenses', 'offline_expense_discards',
    'category_suggestion_aliases', 'category_suggestion_feedback', 'category_suggestion_signal_stats',
    'category_suggestion_outcomes', 'app_feature_flags', 'category_suggestion_model_state', 'category_suggestion_proposals'
  ] loop
    execute format('drop trigger if exists ntk_cutover_write_guard on public.%I', item);
  end loop;
end
$unfreeze$;
drop trigger if exists ntk_cutover_auth_guard on auth.users;
drop trigger if exists ntk_cutover_auth_update_guard on auth.users;
select cron.alter_job(jobid, active => true) from ntk_cutover.paused_cron;
drop table ntk_cutover.paused_cron;
drop function ntk_cutover.reject_write();
drop schema ntk_cutover;
commit;
