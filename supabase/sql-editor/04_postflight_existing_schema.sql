-- Run after the V3 package. Any exception means release is blocked.
-- The final SELECT is the Cron verification to run after 03_schedule_retention_cron.sql.

do $$
begin
  if to_regclass('public.app_feature_flags') is null
    or to_regclass('public.category_suggestion_model_state') is null
    or to_regclass('public.category_suggestion_proposals') is null then
    raise exception 'POSTFLIGHT_V3_TABLE_MISSING';
  end if;

  if to_regprocedure('public.get_category_suggestion_v3(text)') is null
    or to_regprocedure('public.initialize_category_suggestions_v3()') is null
    or to_regprocedure('public.save_expense_v3(uuid,numeric,uuid,date,bigint,text,uuid)') is null
    or to_regprocedure('public.get_expense_report_summary_v2(jsonb,text)') is null
    or to_regprocedure('public.get_expense_report_page_v2(jsonb,text,integer,integer)') is null
    or to_regprocedure('public.get_expense_comparison_summary_v2(jsonb,jsonb)') is null
    or to_regprocedure('public.purge_expired_category_suggestion_state_v3()') is null then
    raise exception 'POSTFLIGHT_V3_FUNCTION_MISSING';
  end if;

  if exists (
    select 1
    from pg_class
    where oid in (
      'public.app_feature_flags'::regclass,
      'public.category_suggestion_model_state'::regclass,
      'public.category_suggestion_proposals'::regclass,
      'public.category_suggestion_outcomes'::regclass
    )
      and not relrowsecurity
  ) then
    raise exception 'POSTFLIGHT_RLS_DISABLED';
  end if;

  if has_table_privilege('authenticated', 'public.category_suggestion_model_state', 'INSERT')
    or has_table_privilege('authenticated', 'public.category_suggestion_model_state', 'UPDATE')
    or has_table_privilege('authenticated', 'public.category_suggestion_model_state', 'DELETE')
    or has_table_privilege('authenticated', 'public.category_suggestion_proposals', 'INSERT')
    or has_table_privilege('authenticated', 'public.category_suggestion_proposals', 'UPDATE')
    or has_table_privilege('authenticated', 'public.category_suggestion_proposals', 'DELETE')
    or has_table_privilege('authenticated', 'public.category_suggestion_outcomes', 'INSERT')
    or has_table_privilege('authenticated', 'public.category_suggestion_outcomes', 'UPDATE')
    or has_table_privilege('authenticated', 'public.category_suggestion_outcomes', 'DELETE') then
    raise exception 'POSTFLIGHT_DERIVED_TABLE_WRITE_PRIVILEGE';
  end if;

  if (select count(*) from pg_trigger where tgrelid = 'public.expenses'::regclass and not tgisinternal
        and tgname in (
          'category_suggestion_v2_expenses_before',
          'category_suggestion_v2_expenses_before_delete',
          'category_suggestion_v2_expenses_after'
        )) <> 3 then
    raise exception 'POSTFLIGHT_EXPENSE_TRIGGER_MISMATCH';
  end if;

  if not exists (
    select 1
    from public.app_feature_flags
    where key = 'category_suggestions_v3' and enabled = false
  ) then
    raise exception 'POSTFLIGHT_FEATURE_FLAG_NOT_DISABLED';
  end if;

  if to_regprocedure('public.initialize_category_suggestions_v2()') is null
    or to_regprocedure('public.reset_category_suggestions_v2()') is null then
    raise exception 'POSTFLIGHT_V2_COMPATIBILITY_MISSING';
  end if;
end;
$$;

select key, enabled, updated_at, updated_by
from public.app_feature_flags
where key = 'category_suggestions_v3';

select c.relname as table_name, c.relrowsecurity as rls_enabled
from pg_class c
where c.oid in (
  'public.app_feature_flags'::regclass,
  'public.category_suggestion_model_state'::regclass,
  'public.category_suggestion_proposals'::regclass,
  'public.category_suggestion_outcomes'::regclass
)
order by c.relname;

select case
  when to_regclass('cron.job') is null then 'CRON_NOT_AVAILABLE'
  else 'CRON_AVAILABLE_VERIFY_WITH_03_SCHEDULE_OUTPUT'
end as cron_status;
