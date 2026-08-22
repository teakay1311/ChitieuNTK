-- SQL Editor package: apply only when preflight returns APPLY_V2_THEN_V3.
-- Source of truth: the V2 block in supabase/migrations/20260820000000_initial_schema_suggestion_v3.sql.
-- Do not use on a new/local database; use the consolidated migration there.
begin;

do $$
begin
  if to_regclass('public.profiles') is null
    or to_regclass('public.categories') is null
    or to_regclass('public.expenses') is null then
    raise exception 'CATEGORY_SUGGESTION_V2_BASELINE_MISSING';
  end if;

  if not exists (select 1 from pg_extension where extname = 'pgcrypto')
    or not exists (select 1 from pg_extension where extname = 'unaccent')
    or to_regprocedure('extensions.digest(text,text)') is null
    or to_regprocedure('extensions.unaccent(text)') is null then
    raise exception 'CATEGORY_SUGGESTION_V2_EXTENSION_MISSING';
  end if;

  if to_regclass('public.category_suggestion_aliases') is not null
    or to_regclass('public.category_suggestion_feedback') is not null
    or to_regclass('public.category_suggestion_signal_stats') is not null
    or to_regclass('public.category_suggestion_outcomes') is not null then
    raise exception 'CATEGORY_SUGGESTION_V2_PARTIAL_OR_ALREADY_INSTALLED';
  end if;
end;
$$;

-- ===== Category Suggestions V2 =====
-- Category suggestion V2 migration. The baseline immediately preceding this file is a
-- byte-for-byte snapshot of the legacy schema before this feature.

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
-- These tables are maintained exclusively by security-definer functions and
-- expense triggers.  Do not leave PostgreSQL's default PUBLIC table grants in
-- place: RLS is not a substitute for revoking direct access to derived data.
revoke all on table public.category_suggestion_feedback from public, anon, authenticated;
revoke all on table public.category_suggestion_signal_stats from public, anon, authenticated;
revoke all on table public.category_suggestion_outcomes from public, anon, authenticated;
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

commit;
