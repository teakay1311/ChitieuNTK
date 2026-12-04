begin;

select plan(6);

insert into auth.users (id, instance_id, aud, role, email, encrypted_password,
  email_confirmed_at, raw_app_meta_data, raw_user_meta_data, created_at, updated_at)
values
  ('71111111-1111-4111-8111-111111111111', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'report-a@example.test', '', now(), '{}', '{}', now(), now()),
  ('72222222-2222-4222-8222-222222222222', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'report-b@example.test', '', now(), '{}', '{}', now(), now());

insert into public.categories (id,user_id,name,icon,color)
values
  ('71111111-1111-4111-8111-111111111112','71111111-1111-4111-8111-111111111111','Report food','Utensils','#ff0000'),
  ('72222222-2222-4222-8222-222222222223','72222222-2222-4222-8222-222222222222','Report private','Utensils','#ff0000');

insert into public.expenses (id,user_id,category_id,amount,date,timestamp,deleted_at)
values
  ('71111111-1111-4111-8111-111111111113','71111111-1111-4111-8111-111111111111','71111111-1111-4111-8111-111111111112',50000,'2026-12-01',1,null),
  ('71111111-1111-4111-8111-111111111114','71111111-1111-4111-8111-111111111111','71111111-1111-4111-8111-111111111112',90000,'2026-12-01',2,now()),
  ('72222222-2222-4222-8222-222222222224','72222222-2222-4222-8222-222222222222','72222222-2222-4222-8222-222222222223',70000,'2026-12-01',3,null);

select set_config('request.jwt.claim.sub','71111111-1111-4111-8111-111111111111',true);
select set_config('request.jwt.claim.role','authenticated',true);
set local role authenticated;

select set_config('test.report_filter', '{
  "startDate":"2026-12-01","endDate":"2026-12-31","timeBucket":"day",
  "pendingIds":["71111111-1111-4111-8111-111111111113","71111111-1111-4111-8111-111111111114","72222222-2222-4222-8222-222222222224"]
}',true);
select set_config('test.report_page', public.get_expense_report_page_v2(current_setting('test.report_filter')::jsonb,'newest',1,50)::text,true);

select is(current_setting('test.report_page')::jsonb->'summary'->>'totalAmount','50000','summary includes one own active expense');
select is(jsonb_array_length(current_setting('test.report_page')::jsonb->'rows'),1,'page includes the same active expense');
select is(current_setting('test.report_page')::jsonb->'summary'->'savedPendingIds',
  '["71111111-1111-4111-8111-111111111113","71111111-1111-4111-8111-111111111114"]'::jsonb,
  'reconciliation includes own deleted expense and excludes the other account');
select is(public.get_expense_report_page_v2(current_setting('test.report_filter')::jsonb,'newest',2,50)->>'totalCount',
  '1','a page beyond the end still reports the actual count');
select ok(not (public.get_expense_report_page_v2(current_setting('test.report_filter')::jsonb - 'timeBucket' - 'pendingIds','newest',1,50) ? 'summary'),
  'old page request retains its response contract');
select is(public.get_expense_comparison_summary_v2(current_setting('test.report_filter')::jsonb,current_setting('test.report_filter')::jsonb)
  ->'comparison'->'savedPendingIds',current_setting('test.report_page')::jsonb->'summary'->'savedPendingIds',
  'comparison uses the same account and pending UUID reconciliation');

select * from finish();
rollback;
