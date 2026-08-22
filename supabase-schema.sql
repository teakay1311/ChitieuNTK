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

-- Category suggestion V2 ---------------------------------------------------
-- This block is deliberately additive and idempotent so existing deployments
-- can apply it without rewriting financial transactions.
alter table public.profiles
  add column if not exists category_suggestions_v2_enabled boolean not null default false,
  add column if not exists category_suggestions_v2_initialized_at timestamptz,
  add column if not exists category_suggestions_v2_model_version integer not null default 2;

alter table public.categories
  add column if not exists suggestion_intent text;

do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conname = 'categories_suggestion_intent_check'
      and conrelid = 'public.categories'::regclass
  ) then
    alter table public.categories
      add constraint categories_suggestion_intent_check check (
        suggestion_intent is null or suggestion_intent in (
          'food_drink', 'groceries', 'transport', 'utilities', 'housing', 'healthcare'
        )
      );
  end if;
end $$;

create unique index if not exists categories_one_active_suggestion_intent_idx
  on public.categories(user_id, suggestion_intent)
  where suggestion_intent is not null
    and hidden_at is null
    and archived_at is null
    and merged_into_category_id is null;

-- Only exact, unambiguous starter category names receive a default intent.
with intent_map(name, suggestion_intent) as (
  values ('Ăn uống'::text, 'food_drink'::text), ('Di chuyển', 'transport'), ('Hóa đơn', 'utilities')
), unique_matches as (
  select category.user_id, intent_map.suggestion_intent, (array_agg(category.id order by category.id))[1] as category_id
  from intent_map
  join public.categories category on category.name = intent_map.name
    and category.hidden_at is null and category.archived_at is null and category.merged_into_category_id is null
  group by category.user_id, intent_map.suggestion_intent
  having count(*) = 1
)
update public.categories category
set suggestion_intent = unique_matches.suggestion_intent
from unique_matches
where category.id = unique_matches.category_id
  and category.suggestion_intent is null;

create table if not exists public.category_suggestion_aliases (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  category_id uuid not null references public.categories(id) on delete restrict,
  phrase text not null,
  normalized_phrase text not null default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz
);

create unique index if not exists category_suggestion_aliases_user_phrase_idx
  on public.category_suggestion_aliases(user_id, normalized_phrase)
  where deleted_at is null;
create index if not exists category_suggestion_aliases_user_category_idx
  on public.category_suggestion_aliases(user_id, category_id)
  where deleted_at is null;

create table if not exists public.category_suggestion_feedback (
  expense_id uuid primary key references public.expenses(id) on delete restrict,
  user_id uuid not null references auth.users(id) on delete cascade,
  category_id uuid not null references public.categories(id) on delete restrict,
  expense_date date not null,
  signals jsonb not null default '[]'::jsonb,
  updated_at timestamptz not null default now()
);

create index if not exists category_suggestion_feedback_user_category_idx
  on public.category_suggestion_feedback(user_id, category_id);

create table if not exists public.category_suggestion_signal_stats (
  user_id uuid not null references auth.users(id) on delete cascade,
  category_id uuid not null references public.categories(id) on delete restrict,
  signal_kind text not null check (signal_kind in ('whole', 'bigram', 'token')),
  signal_key text not null check (signal_key ~ '^[a-f0-9]{64}$'),
  observation_count integer not null check (observation_count > 0),
  weighted_count numeric(16,8) not null check (weighted_count >= 0),
  as_of timestamptz not null,
  last_expense_date date not null,
  updated_at timestamptz not null default now(),
  primary key (user_id, category_id, signal_kind, signal_key)
);

create index if not exists category_suggestion_stats_user_signal_idx
  on public.category_suggestion_signal_stats(user_id, signal_key);
create index if not exists category_suggestion_stats_user_category_idx
  on public.category_suggestion_signal_stats(user_id, category_id);
create index if not exists category_suggestion_stats_user_updated_idx
  on public.category_suggestion_signal_stats(user_id, updated_at desc);

create table if not exists public.category_suggestion_outcomes (
  expense_id uuid primary key references public.expenses(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  suggested_category_id uuid not null references public.categories(id) on delete restrict,
  chosen_category_id uuid not null references public.categories(id) on delete restrict,
  confidence text not null check (confidence in ('high', 'medium')),
  source text not null check (source in ('personal_alias', 'catalog', 'learned_phrase', 'learned_pattern')),
  created_at timestamptz not null default now(),
  expires_at timestamptz not null
);

create index if not exists category_suggestion_outcomes_expires_idx
  on public.category_suggestion_outcomes(expires_at);
create index if not exists category_suggestion_outcomes_user_created_idx
  on public.category_suggestion_outcomes(user_id, created_at desc);

alter table public.category_suggestion_aliases enable row level security;
alter table public.category_suggestion_feedback enable row level security;
alter table public.category_suggestion_signal_stats enable row level security;
alter table public.category_suggestion_outcomes enable row level security;

drop policy if exists "category_suggestion_aliases_select_own" on public.category_suggestion_aliases;
create policy "category_suggestion_aliases_select_own" on public.category_suggestion_aliases
  for select using (auth.uid() = user_id);
drop policy if exists "category_suggestion_aliases_insert_own" on public.category_suggestion_aliases;
create policy "category_suggestion_aliases_insert_own" on public.category_suggestion_aliases
  for insert with check (auth.uid() = user_id);
drop policy if exists "category_suggestion_aliases_update_own" on public.category_suggestion_aliases;
create policy "category_suggestion_aliases_update_own" on public.category_suggestion_aliases
  for update using (auth.uid() = user_id) with check (auth.uid() = user_id);
drop policy if exists "category_suggestion_aliases_delete_own" on public.category_suggestion_aliases;
create policy "category_suggestion_aliases_delete_own" on public.category_suggestion_aliases
  for delete using (auth.uid() = user_id);

create or replace function public.category_suggestion_v2_normalize(p_value text)
returns text language sql immutable set search_path = pg_catalog, public, extensions as $$
  select btrim(regexp_replace(
    regexp_replace(replace(extensions.unaccent(lower(coalesce(p_value, ''))), 'đ', 'd'), '[^a-z]+', ' ', 'g'),
    '\s+', ' ', 'g'
  ));
$$;

create or replace function public.category_suggestion_v2_key(p_user_id uuid, p_kind text, p_value text)
returns text language sql immutable set search_path = pg_catalog, public, extensions as $$
  select encode(extensions.digest(p_user_id::text || '|' || p_kind || '|' || p_value, 'sha256'), 'hex');
$$;

create or replace function public.category_suggestion_v2_signals(p_user_id uuid, p_note text)
returns jsonb
language plpgsql immutable set search_path = pg_catalog, public, extensions as $$
declare
  v_text text := public.category_suggestion_v2_normalize(p_note);
  v_tokens text[] := array[]::text[];
  v_signals jsonb := '[]'::jsonb;
  v_token text;
  v_whole text;
  v_index integer;
begin
  select coalesce(array_agg(token order by ordinal), array[]::text[]) into v_tokens
  from (
    select token, ordinal
    from unnest(regexp_split_to_array(v_text, '\s+')) with ordinality as token_rows(token, ordinal)
    where length(token) >= 3
      and token <> all(array['chi','thu','tien','thanh','toan','hoa','don','ngay','thang','nam','hom','nay','qua','mai','cho','cua','voi','va','the','and','for','from','mua','phi','lan','vnd'])
    order by ordinal
    limit 12
  ) filtered_tokens;

  foreach v_token in array v_tokens loop
    v_signals := v_signals || jsonb_build_array(jsonb_build_object(
      'kind', 'token', 'key', public.category_suggestion_v2_key(p_user_id, 'token', v_token)
    ));
  end loop;

  if cardinality(v_tokens) > 1 then
    for v_index in 1..least(cardinality(v_tokens) - 1, 10) loop
      v_signals := v_signals || jsonb_build_array(jsonb_build_object(
        'kind', 'bigram', 'key', public.category_suggestion_v2_key(p_user_id, 'bigram', v_tokens[v_index] || ' ' || v_tokens[v_index + 1])
      ));
    end loop;
  end if;

  v_whole := array_to_string(v_tokens, ' ');
  if cardinality(v_tokens) between 2 and 6 and length(v_whole) between 5 and 60 then
    v_signals := v_signals || jsonb_build_array(jsonb_build_object(
      'kind', 'whole', 'key', public.category_suggestion_v2_key(p_user_id, 'whole', v_whole)
    ));
  end if;
  return v_signals;
end;
$$;

create or replace function public.category_suggestion_v2_validate_alias()
returns trigger
language plpgsql security definer set search_path = pg_catalog, public, extensions as $$
begin
  new.phrase := btrim(new.phrase);
  new.normalized_phrase := public.category_suggestion_v2_normalize(new.phrase);
  if length(new.phrase) not between 3 and 80 or new.normalized_phrase = '' then
    raise exception 'CATEGORY_SUGGESTION_ALIAS_INVALID';
  end if;
  if not exists (
    select 1 from public.categories
    where id = new.category_id and user_id = new.user_id
      and hidden_at is null and archived_at is null and merged_into_category_id is null
  ) then
    raise exception 'CATEGORY_SUGGESTION_ALIAS_CATEGORY_INVALID';
  end if;
  new.updated_at := now();
  return new;
end;
$$;

drop trigger if exists category_suggestion_v2_validate_alias on public.category_suggestion_aliases;
create trigger category_suggestion_v2_validate_alias
  before insert or update of category_id, phrase, user_id on public.category_suggestion_aliases
  for each row execute function public.category_suggestion_v2_validate_alias();

create or replace function public.category_suggestion_v2_apply_signal(
  p_user_id uuid, p_category_id uuid, p_expense_date date, p_kind text, p_key text, p_direction integer
)
returns void
language plpgsql security definer set search_path = pg_catalog, public, extensions as $$
declare
  v_existing public.category_suggestion_signal_stats;
  v_now timestamptz := clock_timestamp();
  v_weight numeric(16,8);
  v_delta numeric(16,8);
  v_count integer;
begin
  if p_direction not in (-1, 1) then raise exception 'CATEGORY_SUGGESTION_DIRECTION_INVALID'; end if;
  v_delta := exp((-ln(2)::numeric / 180) * greatest(0, current_date - p_expense_date));
  select * into v_existing from public.category_suggestion_signal_stats
  where user_id = p_user_id and category_id = p_category_id and signal_kind = p_kind and signal_key = p_key
  for update;

  if not found then
    if p_direction < 0 then raise exception 'CATEGORY_SUGGESTION_STAT_MISSING'; end if;
    insert into public.category_suggestion_signal_stats (
      user_id, category_id, signal_kind, signal_key, observation_count, weighted_count, as_of, last_expense_date, updated_at
    ) values (p_user_id, p_category_id, p_kind, p_key, 1, v_delta, v_now, p_expense_date, v_now);
    return;
  end if;

  v_weight := v_existing.weighted_count * exp((-ln(2)::numeric / 180) * greatest(0, extract(epoch from (v_now - v_existing.as_of)) / 86400));
  v_weight := greatest(0, v_weight + (p_direction * v_delta));
  v_count := v_existing.observation_count + p_direction;
  if v_count <= 0 or v_weight < 0.000001 then
    delete from public.category_suggestion_signal_stats
    where user_id = p_user_id and category_id = p_category_id and signal_kind = p_kind and signal_key = p_key;
  else
    update public.category_suggestion_signal_stats
    set observation_count = v_count,
        weighted_count = v_weight,
        as_of = v_now,
        last_expense_date = greatest(last_expense_date, p_expense_date),
        updated_at = v_now
    where user_id = p_user_id and category_id = p_category_id and signal_kind = p_kind and signal_key = p_key;
  end if;
end;
$$;

create or replace function public.category_suggestion_v2_remove_expense(p_expense_id uuid)
returns void
language plpgsql security definer set search_path = pg_catalog, public, extensions as $$
declare
  v_feedback public.category_suggestion_feedback;
  v_signal jsonb;
begin
  select * into v_feedback from public.category_suggestion_feedback where expense_id = p_expense_id for update;
  if not found then return; end if;
  for v_signal in select value from jsonb_array_elements(v_feedback.signals) loop
    perform public.category_suggestion_v2_apply_signal(
      v_feedback.user_id, v_feedback.category_id, v_feedback.expense_date,
      v_signal->>'kind', v_signal->>'key', -1
    );
  end loop;
  delete from public.category_suggestion_feedback where expense_id = p_expense_id;
end;
$$;

create or replace function public.category_suggestion_v2_record_expense(p_expense public.expenses)
returns void
language plpgsql security definer set search_path = pg_catalog, public, extensions as $$
declare
  v_signals jsonb;
  v_signal jsonb;
begin
  if p_expense.deleted_at is not null or p_expense.category_id is null then return; end if;
  if not exists (
    select 1 from public.profiles
    where id = p_expense.user_id and category_suggestions_v2_enabled
  ) then return; end if;
  if not exists (select 1 from public.categories where id = p_expense.category_id and user_id = p_expense.user_id) then return; end if;
  v_signals := public.category_suggestion_v2_signals(p_expense.user_id, p_expense.note);
  insert into public.category_suggestion_feedback(expense_id, user_id, category_id, expense_date, signals, updated_at)
  values (p_expense.id, p_expense.user_id, p_expense.category_id, p_expense.date, v_signals, now())
  on conflict (expense_id) do update set
    user_id = excluded.user_id, category_id = excluded.category_id, expense_date = excluded.expense_date,
    signals = excluded.signals, updated_at = excluded.updated_at;
  for v_signal in select value from jsonb_array_elements(v_signals) loop
    perform public.category_suggestion_v2_apply_signal(
      p_expense.user_id, p_expense.category_id, p_expense.date, v_signal->>'kind', v_signal->>'key', 1
    );
  end loop;
end;
$$;

create or replace function public.category_suggestion_v2_expenses_before()
returns trigger
language plpgsql security definer set search_path = pg_catalog, public, extensions as $$
begin
  if tg_op = 'DELETE' then
    perform public.category_suggestion_v2_remove_expense(old.id);
    return old;
  end if;
  if old.note is distinct from new.note
    or old.category_id is distinct from new.category_id
    or old.date is distinct from new.date
    or old.deleted_at is distinct from new.deleted_at then
    perform public.category_suggestion_v2_remove_expense(old.id);
  end if;
  return new;
end;
$$;

create or replace function public.category_suggestion_v2_expenses_after()
returns trigger
language plpgsql security definer set search_path = pg_catalog, public, extensions as $$
begin
  if new.deleted_at is null and new.category_id is not null then
    perform public.category_suggestion_v2_record_expense(new);
  end if;
  return new;
end;
$$;

drop trigger if exists category_suggestion_v2_expenses_before on public.expenses;
create trigger category_suggestion_v2_expenses_before
  before update of note, category_id, date, deleted_at on public.expenses
  for each row execute function public.category_suggestion_v2_expenses_before();
drop trigger if exists category_suggestion_v2_expenses_before_delete on public.expenses;
create trigger category_suggestion_v2_expenses_before_delete
  before delete on public.expenses
  for each row execute function public.category_suggestion_v2_expenses_before();
drop trigger if exists category_suggestion_v2_expenses_after on public.expenses;
create trigger category_suggestion_v2_expenses_after
  after insert or update of note, category_id, date, deleted_at on public.expenses
  for each row execute function public.category_suggestion_v2_expenses_after();

create or replace function public.initialize_category_suggestions_v2()
returns jsonb
language plpgsql security definer set search_path = pg_catalog, public, extensions as $$
declare
  v_user_id uuid := auth.uid();
  v_expense public.expenses;
  v_expected integer;
  v_actual integer;
begin
  if v_user_id is null then raise exception 'AUTH_REQUIRED'; end if;
  perform 1 from public.profiles where id = v_user_id for update;
  if not found then raise exception 'PROFILE_NOT_FOUND'; end if;
  if (select category_suggestions_v2_initialized_at is not null from public.profiles where id = v_user_id) then
    return jsonb_build_object('status', 'ready');
  end if;
  delete from public.category_suggestion_feedback where user_id = v_user_id;
  delete from public.category_suggestion_signal_stats where user_id = v_user_id;
  for v_expense in select * from public.expenses where user_id = v_user_id and deleted_at is null and category_id is not null loop
    perform public.category_suggestion_v2_record_expense(v_expense);
  end loop;
  select count(*) into v_expected from public.expenses where user_id = v_user_id and deleted_at is null and category_id is not null;
  select count(*) into v_actual from public.category_suggestion_feedback where user_id = v_user_id;
  if v_expected <> v_actual then raise exception 'CATEGORY_SUGGESTION_REBUILD_MISMATCH'; end if;
  update public.profiles
  set category_suggestions_v2_initialized_at = now(), category_suggestions_v2_model_version = 2, updated_at = now()
  where id = v_user_id;
  return jsonb_build_object('status', 'ready', 'feedbackCount', v_actual);
end;
$$;

create or replace function public.reset_category_suggestions_v2()
returns void
language plpgsql security definer set search_path = pg_catalog, public, extensions as $$
declare v_user_id uuid := auth.uid(); begin
  if v_user_id is null then raise exception 'AUTH_REQUIRED'; end if;
  delete from public.category_suggestion_outcomes where user_id = v_user_id;
  delete from public.category_suggestion_feedback where user_id = v_user_id;
  delete from public.category_suggestion_signal_stats where user_id = v_user_id;
  update public.profiles set category_suggestions_v2_initialized_at = null, updated_at = now() where id = v_user_id;
end;
$$;

-- Intentionally not granted to browser roles. It is for service-role repair
-- jobs and database integration tests only.
create or replace function public.rebuild_category_suggestions_v2_for_user(p_user_id uuid)
returns jsonb
language plpgsql security definer set search_path = pg_catalog, public, extensions as $$
declare
  v_expense public.expenses;
  v_expected integer;
  v_actual integer;
begin
  if p_user_id is null then raise exception 'USER_REQUIRED'; end if;
  perform 1 from public.profiles where id = p_user_id for update;
  if not found then raise exception 'PROFILE_NOT_FOUND'; end if;
  if not exists (select 1 from public.profiles where id = p_user_id and category_suggestions_v2_enabled) then
    raise exception 'CATEGORY_SUGGESTION_V2_DISABLED';
  end if;
  delete from public.category_suggestion_feedback where user_id = p_user_id;
  delete from public.category_suggestion_signal_stats where user_id = p_user_id;
  for v_expense in select * from public.expenses where user_id = p_user_id and deleted_at is null and category_id is not null loop
    perform public.category_suggestion_v2_record_expense(v_expense);
  end loop;
  select count(*) into v_expected from public.expenses where user_id = p_user_id and deleted_at is null and category_id is not null;
  select count(*) into v_actual from public.category_suggestion_feedback where user_id = p_user_id;
  if v_expected <> v_actual then raise exception 'CATEGORY_SUGGESTION_REBUILD_MISMATCH'; end if;
  update public.profiles
  set category_suggestions_v2_initialized_at = now(), category_suggestions_v2_model_version = 2, updated_at = now()
  where id = p_user_id;
  return jsonb_build_object('status', 'ready', 'feedbackCount', v_actual);
end;
$$;

create or replace function public.get_category_suggestion_evidence_v2(p_signal_keys text[])
returns table(category_id uuid, signal_kind text, signal_key text, observation_count integer, weighted_count numeric, as_of timestamptz, last_expense_date date)
language plpgsql security definer set search_path = pg_catalog, public, extensions as $$
declare v_user_id uuid := auth.uid(); begin
  if v_user_id is null then raise exception 'AUTH_REQUIRED'; end if;
  if cardinality(coalesce(p_signal_keys, array[]::text[])) > 23
    or exists (select 1 from unnest(coalesce(p_signal_keys, array[]::text[])) as key where key !~ '^[a-f0-9]{64}$') then
    raise exception 'CATEGORY_SUGGESTION_SIGNAL_KEYS_INVALID';
  end if;
  return query select stats.category_id, stats.signal_kind, stats.signal_key, stats.observation_count,
    stats.weighted_count, stats.as_of, stats.last_expense_date
  from public.category_suggestion_signal_stats stats
  where stats.user_id = v_user_id and stats.signal_key = any(coalesce(p_signal_keys, array[]::text[]));
end;
$$;

create or replace function public.category_suggestion_v2_record_outcome(p_expense public.expenses, p_context jsonb)
returns void
language plpgsql security definer set search_path = pg_catalog, public, extensions as $$
declare v_suggested uuid; v_confidence text; v_source text; begin
  if p_context is null then return; end if;
  v_suggested := (p_context->>'suggestedCategoryId')::uuid;
  v_confidence := p_context->>'confidence'; v_source := p_context->>'source';
  if v_confidence not in ('high', 'medium') or v_source not in ('personal_alias', 'catalog', 'learned_phrase', 'learned_pattern') then
    raise exception 'CATEGORY_SUGGESTION_CONTEXT_INVALID';
  end if;
  if not exists (select 1 from public.categories where id = v_suggested and user_id = p_expense.user_id)
    or not exists (select 1 from public.categories where id = p_expense.category_id and user_id = p_expense.user_id) then
    raise exception 'CATEGORY_SUGGESTION_CONTEXT_CATEGORY_INVALID';
  end if;
  insert into public.category_suggestion_outcomes(
    expense_id, user_id, suggested_category_id, chosen_category_id, confidence, source, created_at, expires_at
  ) values (p_expense.id, p_expense.user_id, v_suggested, p_expense.category_id, v_confidence, v_source, now(), now() + interval '90 days')
  on conflict (expense_id) do nothing;
end;
$$;

create or replace function public.save_expense_v2(
  p_expense_id uuid, p_amount numeric, p_category_id uuid, p_date date, p_timestamp bigint, p_note text, p_suggestion_context jsonb default null
)
returns public.expenses
language plpgsql security definer set search_path = pg_catalog, public, extensions as $$
declare v_user_id uuid := auth.uid(); v_expense public.expenses; begin
  if v_user_id is null then raise exception 'AUTH_REQUIRED'; end if;
  if p_amount is null or p_amount <= 0 or p_category_id is null or p_date is null or p_timestamp is null then
    raise exception 'EXPENSE_INVALID';
  end if;
  if not exists (select 1 from public.categories where id = p_category_id and user_id = v_user_id
    and hidden_at is null and archived_at is null and merged_into_category_id is null) then
    raise exception 'CATEGORY_NEEDS_REVIEW';
  end if;
  select * into v_expense from public.expenses
  where id = p_expense_id and user_id = v_user_id
  for update;
  if found then return v_expense; end if;
  if exists (select 1 from public.expenses where id = p_expense_id) then
    raise exception 'EXPENSE_ID_NOT_OWNED';
  end if;
  insert into public.expenses(id, user_id, amount, category_id, date, timestamp, note, created_at, updated_at, deleted_at)
  values (p_expense_id, v_user_id, p_amount, p_category_id, p_date, p_timestamp, coalesce(p_note, ''), now(), now(), null)
  returning * into v_expense;
  perform public.category_suggestion_v2_record_outcome(v_expense, p_suggestion_context);
  return v_expense;
end;
$$;

create or replace function public.save_expenses_v2(p_expenses jsonb)
returns setof public.expenses
language plpgsql security invoker set search_path = pg_catalog, public, extensions as $$
declare v_item jsonb; v_expense public.expenses; begin
  if auth.uid() is null then raise exception 'AUTH_REQUIRED'; end if;
  if jsonb_typeof(p_expenses) <> 'array' or jsonb_array_length(p_expenses) = 0 or jsonb_array_length(p_expenses) > 100 then
    raise exception 'EXPENSE_BATCH_INVALID';
  end if;
  for v_item in select value from jsonb_array_elements(p_expenses) loop
    v_expense := public.save_expense_v2(
      (v_item->>'id')::uuid, (v_item->>'amount')::numeric, (v_item->>'categoryId')::uuid,
      (v_item->>'date')::date, (v_item->>'timestamp')::bigint, coalesce(v_item->>'note', ''), v_item->'suggestionContext'
    );
    return next v_expense;
  end loop;
end;
$$;

create or replace function public.sync_offline_expense_draft_v2(
  p_expense_id uuid, p_amount numeric, p_category_id uuid, p_date date, p_timestamp bigint, p_note text, p_suggestion_context jsonb default null
)
returns jsonb
language plpgsql security invoker set search_path = pg_catalog, public, extensions as $$
declare v_user_id uuid := auth.uid(); v_existing public.expenses; begin
  if v_user_id is null then raise exception 'AUTH_REQUIRED'; end if;
  perform pg_advisory_xact_lock(hashtextextended(v_user_id::text || ':' || p_expense_id::text, 0));
  if exists (select 1 from public.offline_expense_discards where user_id = v_user_id and expense_id = p_expense_id) then
    return jsonb_build_object('status', 'cancelled');
  end if;
  select * into v_existing from public.expenses where id = p_expense_id and user_id = v_user_id;
  if found then return jsonb_build_object('status', case when v_existing.deleted_at is null then 'saved' else 'cancelled' end); end if;
  perform public.save_expense_v2(p_expense_id, p_amount, p_category_id, p_date, p_timestamp, p_note, p_suggestion_context);
  return jsonb_build_object('status', 'saved');
end;
$$;

create or replace function public.purge_expired_category_suggestion_outcomes_v2()
returns integer
language plpgsql security definer set search_path = pg_catalog, public, extensions as $$
declare v_deleted integer; begin
  delete from public.category_suggestion_outcomes where expires_at <= now();
  get diagnostics v_deleted = row_count;
  return v_deleted;
end;
$$;

create or replace function public.merge_category(p_source_id uuid, p_target_id uuid)
returns public.categories
language plpgsql security invoker set search_path = public as $$
declare v_user_id uuid := auth.uid(); v_source public.categories; v_target public.categories; begin
  if v_user_id is null then raise exception 'AUTH_REQUIRED'; end if;
  if p_source_id = p_target_id then raise exception 'CATEGORY_MERGE_SELF'; end if;
  select * into v_source from public.categories where id = p_source_id and user_id = v_user_id for update;
  if not found then raise exception 'CATEGORY_SOURCE_NOT_FOUND'; end if;
  select * into v_target from public.categories where id = p_target_id and user_id = v_user_id for update;
  if not found or v_target.hidden_at is not null or v_target.archived_at is not null or v_target.merged_into_category_id is not null then
    raise exception 'CATEGORY_TARGET_NOT_SELECTABLE';
  end if;
  update public.expenses set category_id = p_target_id, updated_at = now() where user_id = v_user_id and category_id = p_source_id;
  update public.category_suggestion_aliases source set category_id = p_target_id, updated_at = now()
  where source.user_id = v_user_id and source.category_id = p_source_id and source.deleted_at is null
    and not exists (select 1 from public.category_suggestion_aliases target where target.user_id = v_user_id
      and target.category_id = p_target_id and target.normalized_phrase = source.normalized_phrase and target.deleted_at is null);
  update public.category_suggestion_aliases source set deleted_at = now(), updated_at = now()
  where source.user_id = v_user_id and source.category_id = p_source_id and source.deleted_at is null
    and exists (select 1 from public.category_suggestion_aliases target where target.user_id = v_user_id
      and target.category_id = p_target_id and target.normalized_phrase = source.normalized_phrase and target.deleted_at is null);
  update public.categories set archived_at = now(), hidden_at = null, merged_into_category_id = p_target_id
  where id = p_source_id and user_id = v_user_id returning * into v_source;
  if v_target.suggestion_intent is null and v_source.suggestion_intent is not null then
    update public.categories set suggestion_intent = v_source.suggestion_intent where id = p_target_id;
  end if;
  return v_source;
end;
$$;

revoke all on function public.category_suggestion_v2_validate_alias() from public, anon, authenticated;
revoke all on function public.category_suggestion_v2_apply_signal(uuid, uuid, date, text, text, integer) from public, anon, authenticated;
revoke all on function public.category_suggestion_v2_remove_expense(uuid) from public, anon, authenticated;
revoke all on function public.category_suggestion_v2_record_expense(public.expenses) from public, anon, authenticated;
revoke all on function public.category_suggestion_v2_expenses_before() from public, anon, authenticated;
revoke all on function public.category_suggestion_v2_expenses_after() from public, anon, authenticated;
revoke all on function public.category_suggestion_v2_record_outcome(public.expenses, jsonb) from public, anon, authenticated;
revoke all on function public.purge_expired_category_suggestion_outcomes_v2() from public, anon, authenticated;
revoke all on function public.initialize_category_suggestions_v2() from public;
revoke all on function public.reset_category_suggestions_v2() from public;
revoke all on function public.rebuild_category_suggestions_v2_for_user(uuid) from public, anon, authenticated;
revoke all on function public.get_category_suggestion_evidence_v2(text[]) from public;
revoke all on function public.save_expense_v2(uuid, numeric, uuid, date, bigint, text, jsonb) from public;
revoke all on function public.save_expenses_v2(jsonb) from public;
revoke all on function public.sync_offline_expense_draft_v2(uuid, numeric, uuid, date, bigint, text, jsonb) from public;
grant execute on function public.initialize_category_suggestions_v2() to authenticated;
grant execute on function public.reset_category_suggestions_v2() to authenticated;
grant execute on function public.get_category_suggestion_evidence_v2(text[]) to authenticated;
grant execute on function public.save_expense_v2(uuid, numeric, uuid, date, bigint, text, jsonb) to authenticated;
grant execute on function public.save_expenses_v2(jsonb) to authenticated;
grant execute on function public.sync_offline_expense_draft_v2(uuid, numeric, uuid, date, bigint, text, jsonb) to authenticated;

do $$
begin
  if not exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    create publication supabase_realtime;
  end if;
  if not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'category_suggestion_aliases') then
    alter publication supabase_realtime add table public.category_suggestion_aliases;
  end if;
  if not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'category_suggestion_signal_stats') then
    alter publication supabase_realtime add table public.category_suggestion_signal_stats;
  end if;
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

  update public.category_suggestion_aliases source
  set category_id = p_target_id,
      updated_at = now()
  where source.user_id = v_user_id
    and source.category_id = p_source_id
    and source.deleted_at is null
    and not exists (
      select 1 from public.category_suggestion_aliases target
      where target.user_id = v_user_id
        and target.category_id = p_target_id
        and target.normalized_phrase = source.normalized_phrase
        and target.deleted_at is null
    );

  update public.category_suggestion_aliases source
  set deleted_at = now(),
      updated_at = now()
  where source.user_id = v_user_id
    and source.category_id = p_source_id
    and source.deleted_at is null
    and exists (
      select 1 from public.category_suggestion_aliases target
      where target.user_id = v_user_id
        and target.category_id = p_target_id
        and target.normalized_phrase = source.normalized_phrase
        and target.deleted_at is null
    );

  update public.categories
  set archived_at = now(),
      hidden_at = null,
      merged_into_category_id = p_target_id
  where id = p_source_id and user_id = v_user_id
  returning * into v_source;

  if v_target.suggestion_intent is null and v_source.suggestion_intent is not null then
    update public.categories
    set suggestion_intent = v_source.suggestion_intent
    where id = p_target_id and user_id = v_user_id;
  end if;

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
