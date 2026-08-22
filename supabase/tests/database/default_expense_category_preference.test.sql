begin;

select plan(11);

insert into auth.users (
  id, instance_id, aud, role, email, encrypted_password,
  email_confirmed_at, raw_app_meta_data, raw_user_meta_data, created_at, updated_at
) values
  ('55555555-5555-5555-5555-555555555555', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'default-a@example.test', '', now(), '{"provider":"email","providers":["email"]}', '{}', now(), now()),
  ('66666666-6666-6666-6666-666666666666', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'default-b@example.test', '', now(), '{"provider":"email","providers":["email"]}', '{}', now(), now());

insert into public.profiles (id, email) values
  ('55555555-5555-5555-5555-555555555555', 'default-a@example.test'),
  ('66666666-6666-6666-6666-666666666666', 'default-b@example.test');

insert into public.categories (id, user_id, name, icon, color) values
  ('55555555-5555-5555-5555-555555555551', '55555555-5555-5555-5555-555555555555', 'Ăn uống', 'Utensils', '#ef4444'),
  ('55555555-5555-5555-5555-555555555552', '55555555-5555-5555-5555-555555555555', 'Di chuyển', 'Car', '#3b82f6'),
  ('66666666-6666-6666-6666-666666666661', '66666666-6666-6666-6666-666666666666', 'Khác', 'Circle', '#64748b');

select set_config('request.jwt.claim.sub', '55555555-5555-5555-5555-555555555555', true);
select set_config('request.jwt.claim.role', 'authenticated', true);
set local role authenticated;

select throws_ok(
  $$update public.profiles set default_expense_category_id = '55555555-5555-5555-5555-555555555551' where id = auth.uid()$$,
  '42501', null,
  'browser role cannot update a profile preference directly'
);

select lives_ok(
  $$select public.update_default_expense_category('55555555-5555-5555-5555-555555555551')$$,
  'owner can set a selectable default category through the RPC'
);

reset role;

select is(
  (select default_expense_category_id from public.profiles where id = '55555555-5555-5555-5555-555555555555'),
  '55555555-5555-5555-5555-555555555551'::uuid,
  'setting a default changes only the profile preference'
);

select set_config('request.jwt.claim.sub', '66666666-6666-6666-6666-666666666666', true);
set local role authenticated;

select throws_ok(
  $$select public.update_default_expense_category('55555555-5555-5555-5555-555555555551')$$,
  'P0001', 'DEFAULT_CATEGORY_NOT_SELECTABLE',
  'a user cannot select another account category as their default'
);

select lives_ok(
  $$select public.update_default_expense_category('66666666-6666-6666-6666-666666666661')$$,
  'a second user can set their own default independently'
);

reset role;

update public.categories set hidden_at = now()
where id = '66666666-6666-6666-6666-666666666661';

select is(
  (select default_expense_category_id from public.profiles where id = '66666666-6666-6666-6666-666666666666'),
  null::uuid,
  'hiding the default category clears only that account preference'
);

select is(
  (select default_expense_category_id from public.profiles where id = '55555555-5555-5555-5555-555555555555'),
  '55555555-5555-5555-5555-555555555551'::uuid,
  'another account preference is unchanged by a foreign category state change'
);

update public.categories set archived_at = now(), merged_into_category_id = '55555555-5555-5555-5555-555555555552'
where id = '55555555-5555-5555-5555-555555555551';

select is(
  (select default_expense_category_id from public.profiles where id = '55555555-5555-5555-5555-555555555555'),
  null::uuid,
  'merging a default category clears it instead of following the merge target'
);

select set_config('request.jwt.claim.sub', '55555555-5555-5555-5555-555555555555', true);
set local role authenticated;

select lives_ok(
  $$select public.update_default_expense_category(null)$$,
  'a user can explicitly choose no default category'
);

reset role;

update public.categories set archived_at = null, merged_into_category_id = null
where id = '55555555-5555-5555-5555-555555555552';
delete from public.categories where id = '55555555-5555-5555-5555-555555555552';

select is(
  (select default_expense_category_id from public.profiles where id = '55555555-5555-5555-5555-555555555555'),
  null::uuid,
  'deleting a category leaves the preference null through the foreign key'
);

select is(
  (select count(*) from public.expenses where user_id in ('55555555-5555-5555-5555-555555555555', '66666666-6666-6666-6666-666666666666')),
  0::bigint,
  'preference lifecycle does not create or modify expenses'
);

select * from finish();
rollback;
