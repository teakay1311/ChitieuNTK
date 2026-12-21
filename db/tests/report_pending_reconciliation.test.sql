begin;

select plan(13);

insert into public.app_users (id, email, name, "emailVerified", "createdAt", "updatedAt") values
  ('71111111-1111-4111-8111-111111111111', 'report-a@example.test', 'QA fixture', true, now(), now()),
  ('72222222-2222-4222-8222-222222222222', 'report-b@example.test', 'QA fixture', true, now(), now());

insert into public.categories (id,user_id,name,icon,color)
values
  ('71111111-1111-4111-8111-111111111112','71111111-1111-4111-8111-111111111111','Report food','Utensils','#ff0000'),
  ('72222222-2222-4222-8222-222222222223','72222222-2222-4222-8222-222222222222','Report private','Utensils','#ff0000');

insert into public.expenses (id,user_id,category_id,amount,date,timestamp,deleted_at)
values
  ('71111111-1111-4111-8111-111111111113','71111111-1111-4111-8111-111111111111','71111111-1111-4111-8111-111111111112',50000,'2026-12-01',1,null),
  ('71111111-1111-4111-8111-111111111114','71111111-1111-4111-8111-111111111111','71111111-1111-4111-8111-111111111112',90000,'2026-12-01',2,now()),
  ('72222222-2222-4222-8222-222222222224','72222222-2222-4222-8222-222222222222','72222222-2222-4222-8222-222222222223',70000,'2026-12-01',3,null);

select set_config('request.jwt.claims', '{"sub":"71111111-1111-4111-8111-111111111111","role":"authenticated"}', true);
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

select is(current_setting('test.report_page')::jsonb->'summary'->'includedPendingIds',
  '["71111111-1111-4111-8111-111111111113"]'::jsonb, 'only the active own UUID used for the total is included');
select is(public.get_expense_report_summary_v2(current_setting('test.report_filter')::jsonb || '{"minAmount":60000}', 'day')->'includedPendingIds',
  '[]'::jsonb, 'an excluded amount is absent from membership');
select is(public.get_expense_report_summary_v2(current_setting('test.report_filter')::jsonb || '{"search":"no match"}', 'day')->'includedPendingIds',
  '[]'::jsonb, 'an excluded search term is absent from membership');
select is(public.get_expense_comparison_summary_v2(current_setting('test.report_filter')::jsonb,
  current_setting('test.report_filter')::jsonb || '{"startDate":"2026-11-01","endDate":"2026-11-30"}')->'comparison'->'includedPendingIds',
  '[]'::jsonb, 'membership is calculated independently for the comparison period');
select ok(not (public.get_expense_report_summary_v2(current_setting('test.report_filter')::jsonb - 'pendingIds', 'day') ? 'includedPendingIds'),
  'older callers that omit pending IDs keep the original response shape');

reset role;
insert into public.categories (id,user_id,name,icon,color)
values ('71111111-1111-4111-8111-111111111115','71111111-1111-4111-8111-111111111111','Report transport','Car','#00ff00');
insert into public.expenses (id,user_id,category_id,amount,date,timestamp)
values ('71111111-1111-4111-8111-111111111116','71111111-1111-4111-8111-111111111111','71111111-1111-4111-8111-111111111115',480000,'2026-12-02',4);
set local role authenticated;
select set_config('test.first_page', public.get_expense_report_page_v2(current_setting('test.report_filter')::jsonb,'newest',1,1)::text,true);
select ok(current_setting('test.first_page')::jsonb->'rows'->0->>'id' = '71111111-1111-4111-8111-111111111116'
  and current_setting('test.first_page')::jsonb->'summary'->'includedPendingIds' = '["71111111-1111-4111-8111-111111111113"]'::jsonb,
  'a pending UUID on the second page still contributes to the summary on the first page');
select set_config('test.category_summary', public.get_expense_report_summary_v2(current_setting('test.report_filter')::jsonb
  || '{"categoryId":"71111111-1111-4111-8111-111111111115"}', 'day')::text,true);
select ok(current_setting('test.category_summary')::jsonb->>'totalAmount' = '480000'
  and current_setting('test.category_summary')::jsonb->'includedPendingIds' = '[]'::jsonb,
  'the filtered total includes its own expenses and excludes saved UUIDs in another category');

select * from finish();
rollback;
