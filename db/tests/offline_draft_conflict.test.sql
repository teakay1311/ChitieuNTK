begin;

select plan(13);

insert into public.app_users (id, email, name, "emailVerified", "createdAt", "updatedAt") values
  ('73333333-3333-4333-8333-333333333331', 'draft@example.test', 'QA fixture', true, now(), now());

insert into public.categories (id, user_id, name, icon, color)
values ('73333333-3333-4333-8333-333333333332', '73333333-3333-4333-8333-333333333331', 'Draft test', 'Utensils', '#ff0000');

insert into public.expenses (id, user_id, category_id, amount, date, timestamp, note, deleted_at)
values
  ('73333333-3333-4333-8333-333333333333', '73333333-3333-4333-8333-333333333331', '73333333-3333-4333-8333-333333333332', 57000, '2026-12-05', 1, 'draft', null),
  ('73333333-3333-4333-8333-333333333334', '73333333-3333-4333-8333-333333333331', '73333333-3333-4333-8333-333333333332', 57000, '2026-12-05', 1, 'draft', now());

select set_config('request.jwt.claims', '{"sub":"73333333-3333-4333-8333-333333333331","role":"authenticated"}', true);
set local role authenticated;

create temp table draft_sync_calls (rpc text, new_id uuid);
insert into draft_sync_calls values
  ('sync_offline_expense_draft','73333333-3333-4333-8333-333333333335'),
  ('sync_offline_expense_draft_v2','73333333-3333-4333-8333-333333333336'),
  ('sync_offline_expense_draft_v3','73333333-3333-4333-8333-333333333337');

select throws_ok(format('select public.%I(%L,85000,%L,%L,1,%L)', rpc,
  '73333333-3333-4333-8333-333333333333', '73333333-3333-4333-8333-333333333332', '2026-12-05', 'draft'),
  'P0001', 'OFFLINE_DRAFT_CONFLICT', rpc || ' preserves edits that differ from the saved amount')
from draft_sync_calls;

create function pg_temp.draft_sync_status(rpc text, id uuid, amount int) returns text
language plpgsql as $$
declare result text;
begin
  execute format('select public.%I($1,$2,%L,%L,1,%L)->>''status''', rpc,
    '73333333-3333-4333-8333-333333333332', '2026-12-05', 'draft') into result using id, amount;
  return result;
end;
$$;

select is(pg_temp.draft_sync_status(rpc, '73333333-3333-4333-8333-333333333333', 57000), 'saved',
  rpc || ' confirms matching contents') from draft_sync_calls;
select is(pg_temp.draft_sync_status(rpc, '73333333-3333-4333-8333-333333333334', 85000), 'cancelled',
  rpc || ' honors cancellation even when the contents differ') from draft_sync_calls;
select is(pg_temp.draft_sync_status(rpc, new_id, 85000), 'saved',
  rpc || ' saves a previously unused UUID') from draft_sync_calls;

select is((select amount::int from public.expenses where id = '73333333-3333-4333-8333-333333333333'),
  57000, 'the confirmed expense was never overwritten');

select * from finish();
rollback;
