-- Read-only postflight for 09_revoke_internal_suggestion_function_access_existing_schema.sql.

do $$
begin
  if has_function_privilege('anon', 'public.category_suggestion_v3_record_expense_raw(public.expenses)', 'EXECUTE')
    or has_function_privilege('authenticated', 'public.category_suggestion_v3_record_expense_raw(public.expenses)', 'EXECUTE') then
    raise exception 'INTERNAL_SUGGESTION_RAW_FUNCTION_EXPOSED';
  end if;

  if has_function_privilege('anon', 'public.bootstrap_user_data()', 'EXECUTE')
    or not has_function_privilege('authenticated', 'public.bootstrap_user_data()', 'EXECUTE') then
    raise exception 'BOOTSTRAP_USER_DATA_PRIVILEGE_MISMATCH';
  end if;

  if has_function_privilege('anon', 'public.get_category_suggestion_evidence_v2(text[])', 'EXECUTE')
    or not has_function_privilege('authenticated', 'public.get_category_suggestion_evidence_v2(text[])', 'EXECUTE') then
    raise exception 'SUGGESTION_EVIDENCE_PRIVILEGE_MISMATCH';
  end if;

  if has_function_privilege('anon', 'public.save_expense_v2(uuid,numeric,uuid,date,bigint,text,jsonb)', 'EXECUTE')
    or not has_function_privilege('authenticated', 'public.save_expense_v2(uuid,numeric,uuid,date,bigint,text,jsonb)', 'EXECUTE') then
    raise exception 'SAVE_EXPENSE_V2_PRIVILEGE_MISMATCH';
  end if;
end;
$$;
