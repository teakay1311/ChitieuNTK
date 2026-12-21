begin;
select plan(8);

select ok(
  not has_function_privilege('anon', 'public.category_suggestion_v3_record_expense_raw(public.expenses)', 'EXECUTE'),
  'anon cannot invoke the internal raw suggestion writer'
);
select ok(
  not has_function_privilege('authenticated', 'public.category_suggestion_v3_record_expense_raw(public.expenses)', 'EXECUTE'),
  'authenticated cannot invoke the internal raw suggestion writer'
);
select ok(
  not has_function_privilege('anon', 'public.bootstrap_user_data()', 'EXECUTE'),
  'anon cannot bootstrap a profile'
);
select ok(
  has_function_privilege('authenticated', 'public.bootstrap_user_data()', 'EXECUTE'),
  'authenticated can bootstrap a profile'
);
select ok(
  not has_function_privilege('anon', 'public.get_category_suggestion_evidence_v2(text[])', 'EXECUTE'),
  'anon cannot read suggestion evidence'
);
select ok(
  has_function_privilege('authenticated', 'public.get_category_suggestion_evidence_v2(text[])', 'EXECUTE'),
  'authenticated can read owned suggestion evidence through the RPC'
);
select ok(
  not has_function_privilege('anon', 'public.save_expense_v2(uuid,numeric,uuid,date,bigint,text,jsonb)', 'EXECUTE'),
  'anon cannot save an expense through V2 compatibility RPC'
);
select ok(
  has_function_privilege('authenticated', 'public.save_expense_v2(uuid,numeric,uuid,date,bigint,text,jsonb)', 'EXECUTE'),
  'authenticated retains V2 compatibility save access'
);

select * from finish();
rollback;
