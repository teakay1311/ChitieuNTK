begin;
select no_plan();
insert into public.app_users(id,email,name,"emailVerified","createdAt","updatedAt") values
('91111111-1111-4111-8111-111111111111','reliability-a@example.test','QA',true,now(),now()),
('92222222-2222-4222-8222-222222222222','reliability-b@example.test','QA',true,now(),now());
insert into public.profiles(id) values('91111111-1111-4111-8111-111111111111'),('92222222-2222-4222-8222-222222222222');
update public.category_suggestion_model_state set status='ready' where user_id='91111111-1111-4111-8111-111111111111';
insert into public.categories(id,user_id,name,icon,color) values
('91111111-1111-4111-8111-111111111101','91111111-1111-4111-8111-111111111111','Coffee','Utensils','#ff0000'),
('91111111-1111-4111-8111-111111111102','91111111-1111-4111-8111-111111111111','Aging','Utensils','#ff0000'),
('91111111-1111-4111-8111-111111111103','91111111-1111-4111-8111-111111111111','Empty alias','Utensils','#ff0000'),
('91111111-1111-4111-8111-111111111104','91111111-1111-4111-8111-111111111111','Old proposal','Utensils','#ff0000'),
('91111111-1111-4111-8111-111111111105','91111111-1111-4111-8111-111111111111','Deleted proposal','Utensils','#ff0000'),
('92222222-2222-4222-8222-222222222201','92222222-2222-4222-8222-222222222222','Private','Utensils','#ff0000');
select set_config('request.jwt.claims','{"sub":"91111111-1111-4111-8111-111111111111"}',true);
set local role authenticated;
select throws_ok($$select public.get_expense_report_page_v2('{"startDate":"2026-12-01","endDate":"2026-12-31"}','newest',null,50)$$,'P0001','REPORT_FILTER_INVALID','T01 null page is rejected');
select throws_ok($$select public.get_expense_report_page_v2('{"startDate":"2026-12-01","endDate":"2026-12-31"}','newest',1,null)$$,'P0001','REPORT_FILTER_INVALID','T01 null page size cannot disable limit');
select throws_ok($$select public.get_expense_report_page_v2('{"startDate":"2026-12-01","endDate":"2026-12-31"}',null,1,50)$$,'P0001','REPORT_FILTER_INVALID','T01 null sort is rejected');
select throws_ok($$select public.get_expense_report_summary_v2('{"startDate":"2026-12-01","endDate":"2026-12-31"}',null)$$,'P0001','REPORT_FILTER_INVALID','T01 null bucket is rejected');
select throws_ok($$select public.get_expense_report_page_v2('{"startDate":"2026-12-01","endDate":"2026-12-31","categoryId":"92222222-2222-4222-8222-222222222201"}','newest',1,50)$$,'P0001','REPORT_CATEGORY_INVALID','T01 page without bucket still validates category ownership');
select throws_ok($$select public.commit_expense_import('91111111-1111-4111-8111-111111111190','hash','qa.csv','[]',null)$$,'P0001','IMPORT_RESOLUTION_INVALID','T08 null import resolution is rejected before writes');
select throws_ok($$select public.save_expense_v3(null,1,'91111111-1111-4111-8111-111111111101',current_date,1,'coffee',null)$$,'P0001','EXPENSE_INVALID','T08 null save UUID is rejected');
select throws_ok($$select public.discard_offline_expense_draft(null)$$,'P0001','OFFLINE_DRAFT_INVALID','T08 null discard UUID is rejected');
select lives_ok($$select public.save_expense_v3('91111111-1111-4111-8111-111111111151',50000,'91111111-1111-4111-8111-111111111101',current_date,1,'coffee',null)$$,'T02 expense can be saved with optional null proposal');
reset role;
select is((select observation_count from public.category_suggestion_signal_stats where user_id=auth.uid() and category_id='91111111-1111-4111-8111-111111111101' and signal_kind='token'),1,'T02 initial expense contributes once');
set local role authenticated;
update public.expenses set amount=60000,note=note,category_id=category_id,date=date where id='91111111-1111-4111-8111-111111111151';
update public.expenses set amount=70000,note=note,category_id=category_id,date=date where id='91111111-1111-4111-8111-111111111151';
update public.expenses set amount=80000,note=note,category_id=category_id,date=date where id='91111111-1111-4111-8111-111111111151';
reset role;
select is((select observation_count from public.category_suggestion_signal_stats where user_id=auth.uid() and category_id='91111111-1111-4111-8111-111111111101' and signal_kind='token'),1,'T02 repeated amount-only edits do not learn again');
insert into public.expenses(id,user_id,category_id,amount,date,timestamp,note) values
('91111111-1111-4111-8111-111111111152',auth.uid(),'91111111-1111-4111-8111-111111111102',1,current_date,1,'aging'),
('91111111-1111-4111-8111-111111111153',auth.uid(),'91111111-1111-4111-8111-111111111102',1,current_date-3650,1,'aging');
update public.category_suggestion_signal_stats set weighted_count=1.00000080,as_of=clock_timestamp()-interval '60 seconds' where user_id=auth.uid() and category_id='91111111-1111-4111-8111-111111111102';
set local role authenticated;
select lives_ok($$update public.expenses set deleted_at=now() where id='91111111-1111-4111-8111-111111111152'$$,'T03 removal of newer observation succeeds');
reset role;
select is((select observation_count from public.category_suggestion_signal_stats where user_id=auth.uid() and category_id='91111111-1111-4111-8111-111111111102' and signal_kind='token'),1,'T03 tiny remaining weight retains its observation row');
set local role authenticated;
select lives_ok($$update public.expenses set note='aging corrected' where id='91111111-1111-4111-8111-111111111153'$$,'T03 old expense remains editable after weight decays to zero');
select lives_ok($$update public.expenses set deleted_at=now() where id='91111111-1111-4111-8111-111111111153'$$,'T03 last old observation can be deleted');
reset role;
select is((select count(*)::integer from public.category_suggestion_signal_stats where user_id=auth.uid() and category_id='91111111-1111-4111-8111-111111111102'),0,'T03 only the final removal clears the stat group');
set local role authenticated;
insert into public.category_suggestion_aliases(user_id,category_id,phrase,deleted_at) values(auth.uid(),'91111111-1111-4111-8111-111111111103','unused alias',now());
select lives_ok($$delete from public.categories where id='91111111-1111-4111-8111-111111111103'$$,'T04 soft-deleted alias does not block empty category deletion');
reset role;
select is((select count(*)::integer from public.category_suggestion_aliases where category_id='91111111-1111-4111-8111-111111111103'),0,'T04 only aliases of deleted category are removed');
insert into public.category_suggestion_proposals(id,user_id,normalized_note_fingerprint,candidates,confidence,expires_at) values
('91111111-1111-4111-8111-111111111181',auth.uid(),public.category_suggestion_v2_key(auth.uid(),'proposal',public.category_suggestion_v2_normalize('outcome coffee')),'[{"categoryId":"91111111-1111-4111-8111-111111111104","source":"catalog"}]','high',now()+interval '15 minutes');
set local role authenticated;
select lives_ok($$select public.save_expense_v3('91111111-1111-4111-8111-111111111154',1000,'91111111-1111-4111-8111-111111111101',current_date,1,'outcome coffee','91111111-1111-4111-8111-111111111181')$$,'T04 outcome fixture can be saved');
select lives_ok($$delete from public.categories where id='91111111-1111-4111-8111-111111111104'$$,'T04 outcome does not block empty suggested-category deletion');
reset role;
select ok((select suggested_category_id is null and chosen_category_id='91111111-1111-4111-8111-111111111101' and confidence='high' and not accepted from public.category_suggestion_outcomes where expense_id='91111111-1111-4111-8111-111111111154'),'T04 outcome classification and chosen category remain intact');
insert into public.category_suggestion_proposals(id,user_id,normalized_note_fingerprint,candidates,confidence,expires_at) values
('91111111-1111-4111-8111-111111111182',auth.uid(),public.category_suggestion_v2_key(auth.uid(),'proposal',public.category_suggestion_v2_normalize('stale coffee')),'[{"categoryId":"91111111-1111-4111-8111-111111111105","source":"catalog"}]','high',now()+interval '15 minutes');
delete from public.categories where id='91111111-1111-4111-8111-111111111105';
set local role authenticated;
select lives_ok($$select public.save_expense_v3('91111111-1111-4111-8111-111111111155',2000,'91111111-1111-4111-8111-111111111101',current_date,1,'stale coffee','91111111-1111-4111-8111-111111111182')$$,'T05 deleted suggestion does not rollback valid chosen expense');
reset role;
select is((select count(*)::integer from public.category_suggestion_outcomes where expense_id='91111111-1111-4111-8111-111111111155'),0,'T05 stale outcome is skipped');
insert into public.categories(id,user_id,name,icon,color,suggestion_intent,hidden_at) values
('91111111-1111-4111-8111-111111111106',auth.uid(),'Hidden source','Utensils','#ff0000','food_drink',now()),
('91111111-1111-4111-8111-111111111107',auth.uid(),'Target','Utensils','#ff0000',null,null),
('91111111-1111-4111-8111-111111111108',auth.uid(),'Intent owner','Utensils','#ff0000','food_drink',null);
set local role authenticated;
select lives_ok($$select public.merge_category('91111111-1111-4111-8111-111111111106','91111111-1111-4111-8111-111111111107')$$,'T06 merging hidden intent does not collide with active third category');
reset role;
select ok((select suggestion_intent is null from public.categories where id='91111111-1111-4111-8111-111111111107'),'T06 target keeps empty intent when another active category owns it');
select is((select suggestion_intent from public.categories where id='91111111-1111-4111-8111-111111111108'),'food_drink','T06 existing active intent owner is unchanged');
update public.categories set hidden_at=now() where id='91111111-1111-4111-8111-111111111101';
set local role authenticated;
select lives_ok($$select public.save_expense_v3('91111111-1111-4111-8111-111111111151',80000,'91111111-1111-4111-8111-111111111101',current_date,999,'coffee',null)$$,'T07 same UUID retry confirms saved payload after category hidden');
select throws_ok($$select public.save_expense_v3('91111111-1111-4111-8111-111111111151',90000,'91111111-1111-4111-8111-111111111101',current_date,999,'coffee',null)$$,'P0001','OFFLINE_DRAFT_CONFLICT','T07 changed payload never confirms as saved');
select public.discard_offline_expense_draft('91111111-1111-4111-8111-111111111159');
select throws_ok($$select public.save_expense_v3('91111111-1111-4111-8111-111111111159',1,'91111111-1111-4111-8111-111111111101',current_date,1,'coffee',null)$$,'P0001','EXPENSE_CANCELLED','T07 tombstone-only cannot be recreated');
select public.discard_offline_expense_draft('91111111-1111-4111-8111-111111111151');
select ok((public.save_expense_v3('91111111-1111-4111-8111-111111111151',80000,'91111111-1111-4111-8111-111111111101',current_date,1,'coffee',null)).deleted_at is not null,'T07 confirmed deleted record remains deleted');
reset role;
update public.categories set hidden_at=null where id='91111111-1111-4111-8111-111111111101';
set local role authenticated;
update public.expenses set deleted_at=null where id='91111111-1111-4111-8111-111111111151';
select ok((public.save_expense_v3('91111111-1111-4111-8111-111111111151',80000,'91111111-1111-4111-8111-111111111101',current_date,1,'coffee',null)).deleted_at is null,'T07 explicit Trash restore is preserved despite old tombstone');
select throws_ok($$select public.save_expenses_v3(jsonb_build_array(
jsonb_build_object('id','91111111-1111-4111-8111-111111111158','amount',3000,'categoryId','91111111-1111-4111-8111-111111111101','date',current_date,'timestamp',1,'note','batch'),
jsonb_build_object('id','91111111-1111-4111-8111-111111111159','amount',3000,'categoryId','91111111-1111-4111-8111-111111111101','date',current_date,'timestamp',1,'note','batch')))$$,'P0001','EXPENSE_CANCELLED','T07 cancelled item rolls back current batch RPC');
select is((select count(*)::integer from public.expenses where id='91111111-1111-4111-8111-111111111158'),0,'T07 earlier item in failed chunk was not committed');
select throws_ok($$delete from public.categories where id='91111111-1111-4111-8111-111111111101'$$,'23503',null,'T04 categories with active expenses remain protected');
reset role;
select ok(exists(select 1 from public.expenses where user_id=auth.uid() and id='91111111-1111-4111-8111-111111111154'),'T05 valid expense survived outcome category deletion');
set local role authenticated;
select throws_ok($$insert into public.expenses(id,user_id,category_id,amount,date,timestamp,note) values('91111111-1111-4111-8111-111111111159',auth.uid(),'91111111-1111-4111-8111-111111111101',1,current_date,1,'legacy retry')$$,'P0001','EXPENSE_CANCELLED','T07 direct insert cannot bypass the same tombstone');
select * from finish();
rollback;
