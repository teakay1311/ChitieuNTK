create extension if not exists pgcrypto;
create schema if not exists extensions;
create extension if not exists unaccent with schema extensions;

create table if not exists public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  email text not null default '',
  monthly_budget numeric not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.categories (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  name text not null,
  icon text not null,
  color text not null,
  created_at timestamptz not null default now()
);

create table if not exists public.expenses (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  category_id uuid references public.categories(id) on delete restrict,
  amount numeric not null check (amount > 0),
  date date not null,
  timestamp bigint not null,
  note text not null default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table public.expenses
  add column if not exists deleted_at timestamptz;

alter table public.profiles
  add column if not exists starter_categories_initialized_at timestamptz;

-- Existing accounts are deliberately considered initialized.  This prevents a
-- schema upgrade from adding categories a person may have intentionally removed.
update public.profiles
set starter_categories_initialized_at = coalesce(starter_categories_initialized_at, created_at, now())
where starter_categories_initialized_at is null;

alter table public.categories
  add column if not exists hidden_at timestamptz,
  add column if not exists archived_at timestamptz,
  add column if not exists merged_into_category_id uuid references public.categories(id) on delete set null;

-- A category may only point to a merge target owned by the same account. The
-- existing foreign key still handles target deletion by clearing the pointer.
update public.categories as source
set merged_into_category_id = null
from public.categories as target
where source.merged_into_category_id = target.id
  and source.user_id <> target.user_id;

create or replace function public.enforce_category_merge_owner()
returns trigger
language plpgsql
security invoker
set search_path = public
as $$
begin
  if new.merged_into_category_id is not null and not exists (
    select 1
    from public.categories as target
    where target.id = new.merged_into_category_id
      and target.user_id = new.user_id
  ) then
    raise exception 'CATEGORY_MERGE_TARGET_OWNER_MISMATCH';
  end if;

  return new;
end;
$$;

drop trigger if exists categories_enforce_merge_owner on public.categories;
create trigger categories_enforce_merge_owner
  before insert or update of merged_into_category_id, user_id
  on public.categories
  for each row execute function public.enforce_category_merge_owner();

revoke all on function public.enforce_category_merge_owner() from public, anon, authenticated;

create table if not exists public.expense_imports (
  id uuid primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  content_hash text not null,
  file_name text not null default '',
  resolution text not null check (resolution in ('import_all', 'skip_duplicates')),
  inserted_count integer not null default 0 check (inserted_count >= 0),
  skipped_count integer not null default 0 check (skipped_count >= 0),
  created_at timestamptz not null default now(),
  completed_at timestamptz not null default now()
);

create table if not exists public.offline_expense_discards (
  user_id uuid not null references auth.users(id) on delete cascade,
  expense_id uuid not null,
  created_at timestamptz not null default now(),
  primary key (user_id, expense_id)
);

alter table public.expenses
  add column if not exists import_id uuid references public.expense_imports(id) on delete set null,
  add column if not exists import_row_index integer;

do $$
begin
  if exists (
    select 1
    from information_schema.table_constraints
    where constraint_schema = 'public'
      and table_name = 'expenses'
      and constraint_name = 'expenses_category_id_fkey'
  ) then
    alter table public.expenses drop constraint expenses_category_id_fkey;
  end if;

  alter table public.expenses
    add constraint expenses_category_id_fkey
    foreign key (category_id)
    references public.categories(id)
    on delete restrict;
end $$;

create index if not exists categories_user_id_created_at_idx on public.categories(user_id, created_at);
create index if not exists categories_user_id_state_idx on public.categories(user_id, archived_at, hidden_at);
create index if not exists expenses_user_id_timestamp_idx on public.expenses(user_id, timestamp desc);
create index if not exists expenses_user_id_deleted_at_timestamp_idx on public.expenses(user_id, deleted_at, timestamp desc);
create index if not exists expenses_user_id_deleted_at_date_idx on public.expenses(user_id, deleted_at, date desc);
create index if not exists expense_imports_user_id_content_hash_idx on public.expense_imports(user_id, content_hash, completed_at desc);
create index if not exists offline_expense_discards_user_id_created_at_idx on public.offline_expense_discards(user_id, created_at desc);
create unique index if not exists expenses_user_id_import_row_idx
  on public.expenses(user_id, import_id, import_row_index)
  where import_id is not null and import_row_index is not null;

alter table public.profiles enable row level security;
alter table public.categories enable row level security;
alter table public.expenses enable row level security;
alter table public.expense_imports enable row level security;
alter table public.offline_expense_discards enable row level security;

drop policy if exists "profiles_select_own" on public.profiles;
create policy "profiles_select_own"
  on public.profiles for select
  using (auth.uid() = id);

drop policy if exists "profiles_insert_own" on public.profiles;
create policy "profiles_insert_own"
  on public.profiles for insert
  with check (auth.uid() = id);

drop policy if exists "profiles_update_own" on public.profiles;
create policy "profiles_update_own"
  on public.profiles for update
  using (auth.uid() = id)
  with check (auth.uid() = id);

drop policy if exists "categories_select_own" on public.categories;
create policy "categories_select_own"
  on public.categories for select
  using (auth.uid() = user_id);

drop policy if exists "categories_insert_own" on public.categories;
create policy "categories_insert_own"
  on public.categories for insert
  with check (auth.uid() = user_id);

drop policy if exists "categories_update_own" on public.categories;
create policy "categories_update_own"
  on public.categories for update
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

drop policy if exists "categories_delete_own" on public.categories;
create policy "categories_delete_own"
  on public.categories for delete
  using (auth.uid() = user_id);

drop policy if exists "expenses_select_own" on public.expenses;
create policy "expenses_select_own"
  on public.expenses for select
  using (auth.uid() = user_id);

drop policy if exists "expenses_insert_own" on public.expenses;
create policy "expenses_insert_own"
  on public.expenses for insert
  with check (
    auth.uid() = user_id
    and exists (
      select 1
      from public.categories
      where categories.id = expenses.category_id
        and categories.user_id = auth.uid()
    )
  );

drop policy if exists "expenses_update_own" on public.expenses;
create policy "expenses_update_own"
  on public.expenses for update
  using (auth.uid() = user_id)
  with check (
    auth.uid() = user_id
    and (
      category_id is null
      or exists (
        select 1
        from public.categories
        where categories.id = expenses.category_id
          and categories.user_id = auth.uid()
      )
    )
  );

drop policy if exists "expenses_delete_own" on public.expenses;
create policy "expenses_delete_own"
  on public.expenses for delete
  using (auth.uid() = user_id);

drop policy if exists "expense_imports_select_own" on public.expense_imports;
create policy "expense_imports_select_own"
  on public.expense_imports for select
  using (auth.uid() = user_id);

drop policy if exists "expense_imports_insert_own" on public.expense_imports;
create policy "expense_imports_insert_own"
  on public.expense_imports for insert
  with check (auth.uid() = user_id);

drop policy if exists "expense_imports_update_own" on public.expense_imports;
create policy "expense_imports_update_own"
  on public.expense_imports for update
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

drop policy if exists "offline_expense_discards_select_own" on public.offline_expense_discards;
create policy "offline_expense_discards_select_own"
  on public.offline_expense_discards for select
  using (auth.uid() = user_id);

drop policy if exists "offline_expense_discards_insert_own" on public.offline_expense_discards;
create policy "offline_expense_discards_insert_own"
  on public.offline_expense_discards for insert
  with check (auth.uid() = user_id);

create or replace function public.bootstrap_user_data()
returns public.profiles
language plpgsql
security invoker
set search_path = public
as $$
declare
  v_user_id uuid := auth.uid();
  v_profile public.profiles;
begin
  if v_user_id is null then
    raise exception 'AUTH_REQUIRED';
  end if;

  insert into public.profiles (id, email, created_at, updated_at)
  values (v_user_id, coalesce(auth.jwt() ->> 'email', ''), now(), now())
  on conflict (id) do nothing;

  select * into v_profile
  from public.profiles
  where id = v_user_id
  for update;

  if v_profile.starter_categories_initialized_at is null then
    insert into public.categories (user_id, name, icon, color, created_at)
    values
      (v_user_id, 'Ăn uống', 'Utensils', '#ef4444', now()),
      (v_user_id, 'Di chuyển', 'Car', '#3b82f6', now()),
      (v_user_id, 'Mua sắm', 'ShoppingBag', '#ec4899', now()),
      (v_user_id, 'Hóa đơn', 'Receipt', '#eab308', now()),
      (v_user_id, 'Giải trí', 'Clapperboard', '#a855f7', now()),
      (v_user_id, 'Khác', 'Wallet', '#64748b', now());

    update public.profiles
    set starter_categories_initialized_at = now(),
        updated_at = now()
    where id = v_user_id
    returning * into v_profile;
  end if;

  return v_profile;
end;
$$;

create or replace function public.restore_starter_categories()
returns integer
language plpgsql
security invoker
set search_path = public
as $$
declare
  v_user_id uuid := auth.uid();
  v_inserted integer := 0;
begin
  if v_user_id is null then
    raise exception 'AUTH_REQUIRED';
  end if;

  with starter(name, icon, color) as (
    values
      ('Ăn uống', 'Utensils', '#ef4444'),
      ('Di chuyển', 'Car', '#3b82f6'),
      ('Mua sắm', 'ShoppingBag', '#ec4899'),
      ('Hóa đơn', 'Receipt', '#eab308'),
      ('Giải trí', 'Clapperboard', '#a855f7'),
      ('Khác', 'Wallet', '#64748b')
  ), inserted as (
    insert into public.categories (user_id, name, icon, color, created_at)
    select v_user_id, starter.name, starter.icon, starter.color, now()
    from starter
    where not exists (
      select 1 from public.categories category
      where category.user_id = v_user_id
        and lower(regexp_replace(btrim(category.name), '[[:space:]]+', ' ', 'g')) = lower(starter.name)
    )
    returning id
  )
  select count(*) into v_inserted from inserted;

  return v_inserted;
end;
$$;

create or replace function public.merge_category(p_source_id uuid, p_target_id uuid)
returns public.categories
language plpgsql
security invoker
set search_path = public
as $$
declare
  v_user_id uuid := auth.uid();
  v_source public.categories;
  v_target public.categories;
begin
  if v_user_id is null then
    raise exception 'AUTH_REQUIRED';
  end if;
  if p_source_id = p_target_id then
    raise exception 'CATEGORY_MERGE_SELF';
  end if;

  select * into v_source
  from public.categories
  where id = p_source_id and user_id = v_user_id
  for update;
  if not found then
    raise exception 'CATEGORY_SOURCE_NOT_FOUND';
  end if;

  select * into v_target
  from public.categories
  where id = p_target_id and user_id = v_user_id
  for update;
  if not found or v_target.hidden_at is not null or v_target.archived_at is not null or v_target.merged_into_category_id is not null then
    raise exception 'CATEGORY_TARGET_NOT_SELECTABLE';
  end if;

  update public.expenses
  set category_id = p_target_id,
      updated_at = now()
  where user_id = v_user_id and category_id = p_source_id;

  update public.categories
  set archived_at = now(),
      hidden_at = null,
      merged_into_category_id = p_target_id
  where id = p_source_id and user_id = v_user_id
  returning * into v_source;

  return v_source;
end;
$$;

create or replace function public.sync_offline_expense_draft(
  p_expense_id uuid,
  p_amount numeric,
  p_category_id uuid,
  p_date date,
  p_timestamp bigint,
  p_note text
)
returns jsonb
language plpgsql
security invoker
set search_path = public
as $$
declare
  v_user_id uuid := auth.uid();
  v_existing public.expenses;
begin
  if v_user_id is null then
    raise exception 'AUTH_REQUIRED';
  end if;
  if p_amount is null or p_amount <= 0 or p_category_id is null or p_date is null or p_timestamp is null then
    raise exception 'OFFLINE_DRAFT_INVALID';
  end if;

  perform pg_advisory_xact_lock(hashtextextended(v_user_id::text || ':' || p_expense_id::text, 0));

  if exists (
    select 1 from public.offline_expense_discards
    where user_id = v_user_id and expense_id = p_expense_id
  ) then
    return jsonb_build_object('status', 'cancelled');
  end if;

  if not exists (
    select 1 from public.categories
    where id = p_category_id
      and user_id = v_user_id
      and hidden_at is null
      and archived_at is null
      and merged_into_category_id is null
  ) then
    raise exception 'CATEGORY_NEEDS_REVIEW';
  end if;

  select * into v_existing
  from public.expenses
  where id = p_expense_id and user_id = v_user_id;

  if found then
    return jsonb_build_object('status', case when v_existing.deleted_at is null then 'saved' else 'cancelled' end);
  end if;

  insert into public.expenses (
    id, user_id, amount, category_id, date, timestamp, note, created_at, updated_at, deleted_at
  ) values (
    p_expense_id, v_user_id, p_amount, p_category_id, p_date, p_timestamp, coalesce(p_note, ''), now(), now(), null
  );

  return jsonb_build_object('status', 'saved');
end;
$$;

create or replace function public.discard_offline_expense_draft(p_expense_id uuid)
returns jsonb
language plpgsql
security invoker
set search_path = public
as $$
declare
  v_user_id uuid := auth.uid();
begin
  if v_user_id is null then
    raise exception 'AUTH_REQUIRED';
  end if;

  perform pg_advisory_xact_lock(hashtextextended(v_user_id::text || ':' || p_expense_id::text, 0));

  insert into public.offline_expense_discards (user_id, expense_id)
  values (v_user_id, p_expense_id)
  on conflict (user_id, expense_id) do nothing;

  update public.expenses
  set deleted_at = coalesce(deleted_at, now()),
      updated_at = now()
  where user_id = v_user_id and id = p_expense_id;

  return jsonb_build_object('status', 'cancelled');
end;
$$;

create or replace function public.get_category_usage()
returns table(category_id uuid, expense_count bigint)
language sql
security invoker
set search_path = public
as $$
  select expenses.category_id, count(*)::bigint
  from public.expenses
  where expenses.user_id = auth.uid()
  group by expenses.category_id;
$$;

create or replace function public.preview_expense_import(p_content_hash text, p_rows jsonb)
returns jsonb
language plpgsql
security invoker
set search_path = public
as $$
declare
  v_user_id uuid := auth.uid();
  v_same_file boolean;
  v_existing_duplicates integer;
  v_file_duplicates integer;
begin
  if v_user_id is null then
    raise exception 'AUTH_REQUIRED';
  end if;

  select exists(
    select 1 from public.expense_imports
    where user_id = v_user_id and content_hash = p_content_hash
  ) into v_same_file;

  with rows as (
    select
      (value ->> 'rowNumber')::integer as row_number,
      (value ->> 'amount')::numeric as amount,
      (value ->> 'date')::date as expense_date,
      lower(regexp_replace(btrim(coalesce(value ->> 'categoryName', '')), '[[:space:]]+', ' ', 'g')) as category_name,
      lower(regexp_replace(btrim(coalesce(value ->> 'note', '')), '[[:space:]]+', ' ', 'g')) as note
    from jsonb_array_elements(p_rows) value
  )
  select count(distinct rows.row_number)::integer into v_existing_duplicates
  from rows
  join lateral (
    select category.*
    from public.categories category
    where category.user_id = v_user_id
      and category.hidden_at is null
      and category.archived_at is null
      and category.merged_into_category_id is null
      and lower(regexp_replace(btrim(category.name), '[[:space:]]+', ' ', 'g')) = rows.category_name
    order by category.created_at, category.id
    limit 1
  ) category on true
  join public.expenses expense
    on expense.user_id = v_user_id
   and expense.deleted_at is null
   and expense.category_id = category.id
   and expense.date = rows.expense_date
   and expense.amount = rows.amount
   and lower(regexp_replace(btrim(expense.note), '[[:space:]]+', ' ', 'g')) = rows.note;

  with rows as (
    select value ->> 'rowFingerprint' as fingerprint
    from jsonb_array_elements(p_rows) value
  ), grouped as (
    select fingerprint, count(*) as item_count
    from rows
    where fingerprint is not null and fingerprint <> ''
    group by fingerprint
  )
  select coalesce(sum(item_count - 1), 0)::integer into v_file_duplicates
  from grouped;

  return jsonb_build_object(
    'sameFile', v_same_file,
    'existingDuplicateCount', coalesce(v_existing_duplicates, 0),
    'fileDuplicateCount', coalesce(v_file_duplicates, 0),
    'requiresConfirmation', v_same_file or coalesce(v_existing_duplicates, 0) > 0 or coalesce(v_file_duplicates, 0) > 0
  );
end;
$$;

create or replace function public.commit_expense_import(
  p_operation_id uuid,
  p_content_hash text,
  p_file_name text,
  p_rows jsonb,
  p_resolution text
)
returns jsonb
language plpgsql
security invoker
set search_path = public
as $$
declare
  v_user_id uuid := auth.uid();
  v_existing public.expense_imports;
  v_preview jsonb;
  v_inserted integer := 0;
  v_skipped integer := 0;
begin
  if v_user_id is null then
    raise exception 'AUTH_REQUIRED';
  end if;
  perform pg_advisory_xact_lock(hashtextextended(v_user_id::text, 0));
  if p_resolution not in ('import_all', 'skip_duplicates') then
    raise exception 'IMPORT_RESOLUTION_INVALID';
  end if;

  select * into v_existing
  from public.expense_imports
  where id = p_operation_id and user_id = v_user_id;
  if found then
    return jsonb_build_object(
      'operationId', v_existing.id,
      'insertedCount', v_existing.inserted_count,
      'skippedCount', v_existing.skipped_count,
      'alreadyCompleted', true
    );
  end if;

  select public.preview_expense_import(p_content_hash, p_rows) into v_preview;
  if coalesce((v_preview ->> 'requiresConfirmation')::boolean, false) and p_resolution is null then
    return v_preview || jsonb_build_object('requiresConfirmation', true);
  end if;

  if jsonb_typeof(p_rows) <> 'array' or jsonb_array_length(p_rows) = 0 then
    raise exception 'IMPORT_ROWS_INVALID';
  end if;

  create temporary table import_rows on commit drop as
  select
    (value ->> 'rowNumber')::integer as row_number,
    (value ->> 'amount')::numeric as amount,
    (value ->> 'date')::date as expense_date,
    (value ->> 'timestamp')::bigint as timestamp,
    regexp_replace(btrim(coalesce(value ->> 'categoryName', '')), '[[:space:]]+', ' ', 'g') as category_name,
    coalesce(value ->> 'note', '') as note
  from jsonb_array_elements(p_rows) value;

  if exists (
    select 1 from import_rows
    where row_number is null
       or amount is null or amount <= 0
       or expense_date is null
       or timestamp is null
       or category_name = ''
  ) then
    raise exception 'IMPORT_ROWS_INVALID';
  end if;

  if exists (
    select 1 from import_rows
    group by row_number
    having count(*) > 1
  ) then
    raise exception 'IMPORT_ROW_NUMBER_DUPLICATE';
  end if;

  insert into public.categories (user_id, name, icon, color, created_at)
  select v_user_id, min(rows.category_name), 'Utensils', '#ef4444', now()
  from import_rows rows
  where not exists (
    select 1 from public.categories category
    where category.user_id = v_user_id
      and category.hidden_at is null
      and category.archived_at is null
      and category.merged_into_category_id is null
      and lower(regexp_replace(btrim(category.name), '[[:space:]]+', ' ', 'g')) = lower(rows.category_name)
  )
  group by lower(regexp_replace(btrim(rows.category_name), '[[:space:]]+', ' ', 'g'));

  create temporary table import_rows_resolved on commit drop as
  select resolved.*,
    row_number() over (
      partition by resolved.category_id, resolved.expense_date, resolved.amount,
        lower(regexp_replace(btrim(resolved.note), '[[:space:]]+', ' ', 'g'))
      order by resolved.row_number
    ) > 1 as duplicate_in_file
  from (
    select rows.*, category.id as category_id,
      exists (
      select 1 from public.expenses expense
      where expense.user_id = v_user_id
        and expense.deleted_at is null
        and expense.category_id = category.id
        and expense.date = rows.expense_date
        and expense.amount = rows.amount
        and lower(regexp_replace(btrim(expense.note), '[[:space:]]+', ' ', 'g')) = lower(regexp_replace(btrim(rows.note), '[[:space:]]+', ' ', 'g'))
      ) as duplicate_existing
    from import_rows rows
    join lateral (
      select category.*
      from public.categories category
      where category.user_id = v_user_id
        and category.hidden_at is null
        and category.archived_at is null
        and category.merged_into_category_id is null
        and lower(regexp_replace(btrim(category.name), '[[:space:]]+', ' ', 'g')) = lower(rows.category_name)
      order by category.created_at, category.id
      limit 1
    ) category on true
  ) resolved;

  insert into public.expense_imports (id, user_id, content_hash, file_name, resolution, inserted_count, skipped_count)
  values (p_operation_id, v_user_id, p_content_hash, coalesce(p_file_name, ''), p_resolution, 0, 0);

  insert into public.expenses (
    id, user_id, amount, category_id, date, timestamp, note, created_at, updated_at, deleted_at, import_id, import_row_index
  )
  select gen_random_uuid(), v_user_id, rows.amount, rows.category_id, rows.expense_date, rows.timestamp, rows.note, now(), now(), null, p_operation_id, rows.row_number
  from import_rows_resolved rows
  where p_resolution = 'import_all' or (not rows.duplicate_existing and not rows.duplicate_in_file);
  get diagnostics v_inserted = row_count;

  select count(*)::integer into v_skipped
  from import_rows_resolved
  where p_resolution = 'skip_duplicates' and (duplicate_existing or duplicate_in_file);

  update public.expense_imports
  set inserted_count = v_inserted,
      skipped_count = v_skipped,
      completed_at = now()
  where id = p_operation_id and user_id = v_user_id;

  return jsonb_build_object(
    'operationId', p_operation_id,
    'insertedCount', v_inserted,
    'skippedCount', v_skipped,
    'alreadyCompleted', false
  );
end;
$$;

create or replace function public.search_expenses(
  p_query text,
  p_amount numeric,
  p_limit integer,
  p_offset integer
)
returns table (
  id uuid,
  user_id uuid,
  category_id uuid,
  amount numeric,
  date date,
  "timestamp" bigint,
  note text,
  created_at timestamptz,
  updated_at timestamptz,
  deleted_at timestamptz,
  category_name text,
  category_icon text,
  category_color text,
  match_reason text,
  total_count bigint
)
language sql
stable
security invoker
set search_path = public, extensions
as $$
  with params as (
    select
      extensions.unaccent(lower(btrim(coalesce(p_query, '')))) as query,
      p_amount as search_amount
  ), matches as (
    select
      expense.id,
      expense.user_id,
      expense.category_id,
      expense.amount,
      expense.date,
      expense.timestamp,
      expense.note,
      expense.created_at,
      expense.updated_at,
      expense.deleted_at,
      category.name as category_name,
      category.icon as category_icon,
      category.color as category_color,
      case
        when params.search_amount is not null and expense.amount = params.search_amount then 'amount'
        when strpos(extensions.unaccent(lower(expense.note)), params.query) = 1 then 'note'
        when strpos(extensions.unaccent(lower(coalesce(category.name, ''))), params.query) = 1 then 'category'
        when strpos(extensions.unaccent(lower(expense.note)), params.query) > 0 then 'note'
        else 'category'
      end as match_reason,
      case
        when params.search_amount is not null and expense.amount = params.search_amount then 1
        when strpos(extensions.unaccent(lower(expense.note)), params.query) = 1 then 2
        when strpos(extensions.unaccent(lower(coalesce(category.name, ''))), params.query) = 1 then 3
        else 4
      end as match_rank
    from public.expenses expense
    left join public.categories category
      on category.id = expense.category_id and category.user_id = expense.user_id
    cross join params
    where expense.user_id = auth.uid()
      and expense.deleted_at is null
      and (
        (params.search_amount is not null and expense.amount = params.search_amount)
        or (
          params.query <> '' and (
            strpos(extensions.unaccent(lower(expense.note)), params.query) > 0
            or strpos(extensions.unaccent(lower(coalesce(category.name, ''))), params.query) > 0
          )
        )
      )
  )
  select
    matches.id,
    matches.user_id,
    matches.category_id,
    matches.amount,
    matches.date,
    matches.timestamp,
    matches.note,
    matches.created_at,
    matches.updated_at,
    matches.deleted_at,
    matches.category_name,
    matches.category_icon,
    matches.category_color,
    matches.match_reason,
    count(*) over() as total_count
  from matches
  order by matches.match_rank, matches.timestamp desc, matches.created_at desc, matches.id desc
  limit least(greatest(coalesce(p_limit, 20), 1), 50)
  offset greatest(coalesce(p_offset, 0), 0);
$$;

revoke all on function public.bootstrap_user_data() from public;
revoke all on function public.restore_starter_categories() from public;
revoke all on function public.merge_category(uuid, uuid) from public;
revoke all on function public.get_category_usage() from public;
revoke all on function public.preview_expense_import(text, jsonb) from public;
revoke all on function public.commit_expense_import(uuid, text, text, jsonb, text) from public;
revoke all on function public.sync_offline_expense_draft(uuid, numeric, uuid, date, bigint, text) from public;
revoke all on function public.discard_offline_expense_draft(uuid) from public;
revoke all on function public.search_expenses(text, numeric, integer, integer) from public;
grant execute on function public.bootstrap_user_data() to authenticated;
grant execute on function public.restore_starter_categories() to authenticated;
grant execute on function public.merge_category(uuid, uuid) to authenticated;
grant execute on function public.get_category_usage() to authenticated;
grant execute on function public.preview_expense_import(text, jsonb) to authenticated;
grant execute on function public.commit_expense_import(uuid, text, text, jsonb, text) to authenticated;
grant execute on function public.sync_offline_expense_draft(uuid, numeric, uuid, date, bigint, text) to authenticated;
grant execute on function public.discard_offline_expense_draft(uuid) to authenticated;
grant execute on function public.search_expenses(text, numeric, integer, integer) to authenticated;

do $$
begin
  if not exists (
    select 1 from pg_publication
    where pubname = 'supabase_realtime'
  ) then
    create publication supabase_realtime;
  end if;

  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'profiles'
  ) then
    alter publication supabase_realtime add table public.profiles;
  end if;

  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'categories'
  ) then
    alter publication supabase_realtime add table public.categories;
  end if;

  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'expenses'
  ) then
    alter publication supabase_realtime add table public.expenses;
  end if;
end $$;
