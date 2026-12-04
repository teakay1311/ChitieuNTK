-- Consolidated database integration suite for Category Suggestions V2 and V3.
-- One transaction is required because pgTAP accepts a single TAP plan per file.
-- Each fixture still uses unique auth users and category/expense IDs.

begin;

select plan(21);

insert into auth.users (
  id, instance_id, aud, role, email, encrypted_password,
  email_confirmed_at, raw_app_meta_data, raw_user_meta_data, created_at, updated_at
) values
  ('11111111-1111-1111-1111-111111111111', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'v2-a@example.test', '', now(), '{"provider":"email","providers":["email"]}', '{}', now(), now()),
  ('22222222-2222-2222-2222-222222222222', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'v2-b@example.test', '', now(), '{"provider":"email","providers":["email"]}', '{}', now(), now());

insert into public.profiles (id, email, category_suggestions_v2_enabled)
values
  ('11111111-1111-1111-1111-111111111111', 'v2-a@example.test', true),
  ('22222222-2222-2222-2222-222222222222', 'v2-b@example.test', true);

update public.category_suggestion_model_state set status = 'ready'
where user_id in ('11111111-1111-1111-1111-111111111111', '22222222-2222-2222-2222-222222222222');

insert into public.categories (id, user_id, name, icon, color, suggestion_intent)
values
  ('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaa1', '11111111-1111-1111-1111-111111111111', 'Ăn uống', 'Utensils', '#ef4444', 'food_drink'),
  ('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaa2', '11111111-1111-1111-1111-111111111111', 'Công việc', 'Briefcase', '#3b82f6', null),
  ('bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbb1', '22222222-2222-2222-2222-222222222222', 'Di chuyển', 'Car', '#3b82f6', 'transport');

select is(
  public.category_suggestion_v2_normalize('  ĐIỆN—lực #123  '),
  'dien luc',
  'normalization matches the V2 Vietnamese fixture'
);

select set_config('request.jwt.claim.sub', '11111111-1111-1111-1111-111111111111', true);
select set_config('request.jwt.claim.role', 'authenticated', true);
set local role authenticated;

select lives_ok(
  $$insert into public.category_suggestion_aliases (user_id, category_id, phrase)
    values ('11111111-1111-1111-1111-111111111111', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaa2', 'Highlands Coffee')$$,
  'owner can create a selectable personal alias'
);

select is(
  (select normalized_phrase from public.category_suggestion_aliases where user_id = auth.uid()),
  'highlands coffee',
  'alias trigger persists only its normalized phrase'
);

select throws_ok(
  $$insert into public.category_suggestion_aliases (user_id, category_id, phrase)
    values ('11111111-1111-1111-1111-111111111111', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaa1', 'Highlands Coffee')$$,
  '23505',
  null,
  'same-account active duplicate alias is rejected'
);

select lives_ok(
  $$select public.save_expense_v2(
    'eeeeeeee-eeee-eeee-eeee-eeeeeeeeeee1', 55000,
    'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaa2', current_date, 1,
    'Highlands Coffee', '{"suggestedCategoryId":"aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaa1","confidence":"high","source":"catalog"}'::jsonb
  )$$,
  'V2 compatibility save writes one expense while discarding client telemetry'
);

reset role;

select is(
  (select count(*) from public.category_suggestion_feedback where user_id = auth.uid()),
  1::bigint,
  'expense trigger creates one feedback snapshot'
);

select ok(
  (select count(*) from public.category_suggestion_signal_stats where user_id = auth.uid()) > 0,
  'expense trigger updates signal statistics'
);

select is(
  (select count(*) from public.category_suggestion_outcomes where user_id = auth.uid()),
  0::bigint,
  'V2 compatibility save ignores client-owned outcome telemetry'
);

select set_config('request.jwt.claim.sub', '22222222-2222-2222-2222-222222222222', true);
set local role authenticated;
select is(
  (select count(*) from public.category_suggestion_aliases),
  0::bigint,
  'RLS does not expose user A aliases to user B'
);

select throws_ok(
  $$select public.save_expense_v2(
    'eeeeeeee-eeee-eeee-eeee-eeeeeeeeeee2', 1000,
    'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaa1', current_date, 2, 'foreign category', null
  )$$,
  'P0001',
  'CATEGORY_NEEDS_REVIEW',
  'V2 RPC rejects a category owned by another account'
);

reset role;

-- ===== Category Suggestions V3 =====

insert into auth.users (id, instance_id, aud, role, email, encrypted_password, email_confirmed_at, raw_app_meta_data, raw_user_meta_data, created_at, updated_at)
values
  ('33333333-3333-3333-3333-333333333333', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'v3-a@example.test', '', now(), '{"provider":"email","providers":["email"]}', '{}', now(), now()),
  ('44444444-4444-4444-4444-444444444444', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'v3-b@example.test', '', now(), '{"provider":"email","providers":["email"]}', '{}', now(), now());

insert into public.profiles (id, email) values
  ('33333333-3333-3333-3333-333333333333', 'v3-a@example.test'),
  ('44444444-4444-4444-4444-444444444444', 'v3-b@example.test');
insert into public.categories (id, user_id, name, icon, color, suggestion_intent) values
  ('cccccccc-cccc-cccc-cccc-ccccccccccc1', '33333333-3333-3333-3333-333333333333', 'Ăn uống', 'Utensils', '#ef4444', 'food_drink'),
  ('dddddddd-dddd-dddd-dddd-ddddddddddd1', '44444444-4444-4444-4444-444444444444', 'Khác', 'Circle', '#64748b', null);
update public.app_feature_flags set enabled = true where key = 'category_suggestions_v3';

select set_config('request.jwt.claim.sub', '33333333-3333-3333-3333-333333333333', true);
select set_config('request.jwt.claim.role', 'authenticated', true);
set local role authenticated;

select is((public.get_category_suggestion_status_v3()->>'status'), 'uninitialized', 'V3 state is distinct from the global flag');
select lives_ok($$select public.initialize_category_suggestions_v3()$$, 'initialization is atomic for an empty account');
select is((public.get_category_suggestion_status_v3()->>'status'), 'ready', 'initialization makes V3 ready');

select lives_ok($$insert into public.category_suggestion_aliases(user_id,category_id,phrase) values ('33333333-3333-3333-3333-333333333333','cccccccc-cccc-cccc-cccc-ccccccccccc1','My Cafe')$$, 'owner may add V3 alias');
select ok((public.get_category_suggestion_v3('My Cafe')->>'proposalId') is not null, 'server creates an ephemeral proposal without storing the note');
select lives_ok($$select public.save_expense_v3('eeeeeeee-eeee-eeee-eeee-eeeeeeeeeee3',10000,'cccccccc-cccc-cccc-cccc-ccccccccccc1',current_date,3,'My Cafe',(public.get_category_suggestion_v3('My Cafe')->>'proposalId')::uuid)$$, 'V3 save accepts a same-user proposal');
reset role;
select is((select count(*) from public.category_suggestion_outcomes where user_id=auth.uid()), 1::bigint, 'proposal is consumed once into a server-derived outcome');

insert into public.category_suggestion_proposals (
  id, user_id, normalized_note_fingerprint, candidates, confidence, created_at, expires_at
)
select ('a1000000-0000-4000-8000-' || lpad(n::text, 12, '0'))::uuid,
  '33333333-3333-3333-3333-333333333333', repeat('a', 64), '[{}]'::jsonb, 'high',
  now() - interval '5 minutes' + n * interval '1 second', now() + interval '5 minutes'
from generate_series(1, 100) n;

set local role authenticated;
select ok(public.get_category_suggestion_v3('My Cafe') ? 'proposalId', 'a new proposal can be created past the retention limit');
reset role;
select is((select count(*) from public.category_suggestion_proposals where user_id = auth.uid()),100::bigint,
  'proposal retention keeps 100 rows after inserting');
select ok(
  not exists (select 1 from public.category_suggestion_proposals where id = 'a1000000-0000-4000-8000-000000000001')
    and exists (select 1 from public.category_suggestion_proposals where id = 'a1000000-0000-4000-8000-000000000100'),
  'retention removes old proposals and preserves the most recent ones'
);

select set_config('request.jwt.claim.sub', '44444444-4444-4444-4444-444444444444', true);
set local role authenticated;
select throws_ok($$select count(*) from public.category_suggestion_proposals$$, '42501', null, 'browser role cannot read server-only proposals');

reset role;
select * from finish();
rollback;
