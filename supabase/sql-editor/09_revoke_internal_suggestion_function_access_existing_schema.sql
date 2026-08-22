-- SQL Editor package: close unintended SECURITY DEFINER RPC access.
-- This is permission-only and does not alter financial, profile, or suggestion data.
begin;

revoke all on function public.category_suggestion_v3_record_expense_raw(public.expenses)
  from public, anon, authenticated;

revoke all on function public.bootstrap_user_data()
  from public, anon;
grant execute on function public.bootstrap_user_data()
  to authenticated;

revoke all on function public.get_category_suggestion_evidence_v2(text[])
  from public, anon;
grant execute on function public.get_category_suggestion_evidence_v2(text[])
  to authenticated;

revoke all on function public.save_expense_v2(uuid, numeric, uuid, date, bigint, text, jsonb)
  from public, anon;
grant execute on function public.save_expense_v2(uuid, numeric, uuid, date, bigint, text, jsonb)
  to authenticated;

commit;
