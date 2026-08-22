-- SQL Editor package: apply only when preflight returns APPLY_V3_ONLY.
-- Source of truth: the V3 block in supabase/migrations/20260820000000_initial_schema_suggestion_v3.sql.
-- Do not use on a new/local database; use the consolidated migration there.
begin;

do $$
begin
  if to_regclass('public.profiles') is null
    or to_regclass('public.categories') is null
    or to_regclass('public.expenses') is null
    or to_regclass('public.category_suggestion_aliases') is null
    or to_regclass('public.category_suggestion_feedback') is null
    or to_regclass('public.category_suggestion_signal_stats') is null
    or to_regclass('public.category_suggestion_outcomes') is null then
    raise exception 'CATEGORY_SUGGESTION_V3_V2_PREREQUISITE_MISSING';
  end if;

  if to_regclass('public.app_feature_flags') is not null then
    raise exception 'CATEGORY_SUGGESTION_V3_ALREADY_OR_PARTIALLY_INSTALLED';
  end if;
end;
$$;

-- ===== Reliability, report scale, and Category Suggestions V3 =====
-- Reliability, server-authoritative category suggestions, and scalable reports.
-- This migration is additive. V2 writers remain available during the compatibility window.

create table if not exists public.app_feature_flags (
  key text primary key check (key = 'category_suggestions_v3'),
  enabled boolean not null default false,
  updated_at timestamptz not null default now(),
  updated_by uuid references auth.users(id) on delete set null
);
insert into public.app_feature_flags (key, enabled)
values ('category_suggestions_v3', false)
on conflict (key) do nothing;
alter table public.app_feature_flags enable row level security;
drop policy if exists "app_feature_flags_read_authenticated" on public.app_feature_flags;
create policy "app_feature_flags_read_authenticated" on public.app_feature_flags
  for select to authenticated using (true);
revoke all on table public.app_feature_flags from public, anon, authenticated;
grant select on table public.app_feature_flags to authenticated;

create table if not exists public.category_suggestion_model_state (
  user_id uuid primary key references auth.users(id) on delete cascade,
  status text not null default 'uninitialized' check (status in ('uninitialized', 'initializing', 'ready')),
  model_version integer not null default 3,
  initialized_at timestamptz null,
  updated_at timestamptz not null default now()
);
insert into public.category_suggestion_model_state (user_id)
select id from public.profiles
on conflict (user_id) do nothing;
create or replace function public.category_suggestion_v3_create_model_state()
returns trigger language plpgsql security definer set search_path = pg_catalog, public, extensions as $$
begin
  insert into public.category_suggestion_model_state(user_id) values (new.id) on conflict (user_id) do nothing;
  return new;
end;
$$;
drop trigger if exists category_suggestion_v3_profile_state on public.profiles;
create trigger category_suggestion_v3_profile_state
  after insert on public.profiles for each row execute function public.category_suggestion_v3_create_model_state();
alter table public.category_suggestion_model_state enable row level security;
revoke all on table public.category_suggestion_model_state from public, anon, authenticated;

create table if not exists public.category_suggestion_proposals (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  normalized_note_fingerprint text not null check (normalized_note_fingerprint ~ '^[a-f0-9]{64}$'),
  candidates jsonb not null check (jsonb_typeof(candidates) = 'array' and jsonb_array_length(candidates) between 1 and 3),
  confidence text not null check (confidence in ('high', 'medium')),
  created_at timestamptz not null default now(),
  expires_at timestamptz not null
);
create index if not exists category_suggestion_proposals_user_created_idx
  on public.category_suggestion_proposals(user_id, created_at desc);
create index if not exists category_suggestion_proposals_expires_idx
  on public.category_suggestion_proposals(expires_at);
alter table public.category_suggestion_proposals enable row level security;
revoke all on table public.category_suggestion_proposals from public, anon, authenticated;

-- Aliases are the single V3 model table deliberately managed from Settings.
-- RLS and the existing ownership/selectability trigger remain the guardrails.
grant select, insert, update, delete on table public.category_suggestion_aliases to authenticated;

alter table public.category_suggestion_outcomes
  add column if not exists candidate_count smallint,
  add column if not exists accepted boolean;
update public.category_suggestion_outcomes
set candidate_count = coalesce(candidate_count, 1),
    accepted = coalesce(accepted, suggested_category_id = chosen_category_id)
where candidate_count is null or accepted is null;
alter table public.category_suggestion_outcomes
  alter column candidate_count set not null,
  alter column accepted set not null;

-- Browser roles may read their profile, but all writes go through narrow RPCs.
revoke insert, update on table public.profiles from public, anon, authenticated;

create or replace function public.bootstrap_user_data()
returns public.profiles
language plpgsql security definer set search_path = pg_catalog, public, extensions as $$
declare
  v_user_id uuid := auth.uid();
  v_profile public.profiles;
begin
  if v_user_id is null then raise exception 'AUTH_REQUIRED'; end if;
  insert into public.profiles (id, email, created_at, updated_at)
  values (v_user_id, coalesce(auth.jwt() ->> 'email', ''), now(), now())
  on conflict (id) do nothing;
  insert into public.category_suggestion_model_state (user_id)
  values (v_user_id) on conflict (user_id) do nothing;
  select * into v_profile from public.profiles where id = v_user_id for update;
  if v_profile.starter_categories_initialized_at is null then
    insert into public.categories (user_id, name, icon, color, created_at)
    values
      (v_user_id, 'Ăn uống', 'Utensils', '#ef4444', now()),
      (v_user_id, 'Di chuyển', 'Car', '#3b82f6', now()),
      (v_user_id, 'Mua sắm', 'ShoppingBag', '#ec4899', now()),
      (v_user_id, 'Hóa đơn', 'Receipt', '#eab308', now()),
      (v_user_id, 'Giải trí', 'Clapperboard', '#a855f7', now()),
      (v_user_id, 'Khác', 'Wallet', '#64748b', now());
    update public.profiles set starter_categories_initialized_at = now(), updated_at = now()
    where id = v_user_id returning * into v_profile;
  end if;
  return v_profile;
end;
$$;

create or replace function public.update_monthly_budget(p_monthly_budget numeric)
returns public.profiles
language plpgsql security definer set search_path = pg_catalog, public, extensions as $$
declare v_user_id uuid := auth.uid(); v_profile public.profiles;
begin
  if v_user_id is null then raise exception 'AUTH_REQUIRED'; end if;
  if p_monthly_budget is null or p_monthly_budget < 0 or p_monthly_budget > 999999999999999 then
    raise exception 'MONTHLY_BUDGET_INVALID';
  end if;
  update public.profiles set monthly_budget = p_monthly_budget, updated_at = now()
  where id = v_user_id returning * into v_profile;
  if not found then raise exception 'PROFILE_NOT_FOUND'; end if;
  return v_profile;
end;
$$;

create or replace function public.get_category_suggestion_status_v3()
returns jsonb
language plpgsql security definer set search_path = pg_catalog, public, extensions as $$
declare v_user_id uuid := auth.uid(); v_enabled boolean; v_state public.category_suggestion_model_state;
begin
  if v_user_id is null then raise exception 'AUTH_REQUIRED'; end if;
  select enabled into v_enabled from public.app_feature_flags where key = 'category_suggestions_v3';
  insert into public.category_suggestion_model_state (user_id) values (v_user_id) on conflict (user_id) do nothing;
  select * into v_state from public.category_suggestion_model_state where user_id = v_user_id;
  return jsonb_build_object('enabled', coalesce(v_enabled, false), 'status', v_state.status, 'modelVersion', 3);
end;
$$;

create or replace function public.category_suggestion_v3_state_is_ready(p_user_id uuid)
returns boolean
language plpgsql security definer set search_path = pg_catalog, public, extensions as $$
declare v_status text;
begin
  select status into v_status from public.category_suggestion_model_state
  where user_id = p_user_id for key share;
  return coalesce(v_status = 'ready', false);
end;
$$;

create or replace function public.category_suggestion_v3_record_expense_raw(p_expense public.expenses)
returns void
language plpgsql security definer set search_path = pg_catalog, public, extensions as $$
declare v_signals jsonb; v_signal jsonb;
begin
  if p_expense.deleted_at is not null or p_expense.category_id is null then return; end if;
  if not exists (select 1 from public.categories where id = p_expense.category_id and user_id = p_expense.user_id) then return; end if;
  v_signals := public.category_suggestion_v2_signals(p_expense.user_id, p_expense.note);
  insert into public.category_suggestion_feedback(expense_id, user_id, category_id, expense_date, signals, updated_at)
  values (p_expense.id, p_expense.user_id, p_expense.category_id, p_expense.date, v_signals, now())
  on conflict (expense_id) do update set user_id = excluded.user_id, category_id = excluded.category_id,
    expense_date = excluded.expense_date, signals = excluded.signals, updated_at = excluded.updated_at;
  for v_signal in select value from jsonb_array_elements(v_signals) loop
    perform public.category_suggestion_v2_apply_signal(p_expense.user_id, p_expense.category_id, p_expense.date,
      v_signal->>'kind', v_signal->>'key', 1);
  end loop;
end;
$$;

create or replace function public.category_suggestion_v2_record_expense(p_expense public.expenses)
returns void
language plpgsql security definer set search_path = pg_catalog, public, extensions as $$
begin
  if public.category_suggestion_v3_state_is_ready(p_expense.user_id) then
    perform public.category_suggestion_v3_record_expense_raw(p_expense);
  end if;
end;
$$;

create or replace function public.category_suggestion_v2_remove_expense(p_expense_id uuid)
returns void
language plpgsql security definer set search_path = pg_catalog, public, extensions as $$
declare v_feedback public.category_suggestion_feedback; v_signal jsonb;
begin
  select * into v_feedback from public.category_suggestion_feedback where expense_id = p_expense_id for update;
  if not found or not public.category_suggestion_v3_state_is_ready(v_feedback.user_id) then return; end if;
  for v_signal in select value from jsonb_array_elements(v_feedback.signals) loop
    perform public.category_suggestion_v2_apply_signal(v_feedback.user_id, v_feedback.category_id, v_feedback.expense_date,
      v_signal->>'kind', v_signal->>'key', -1);
  end loop;
  delete from public.category_suggestion_feedback where expense_id = p_expense_id;
end;
$$;

create or replace function public.initialize_category_suggestions_v3()
returns jsonb
language plpgsql security definer set search_path = pg_catalog, public, extensions as $$
declare v_user_id uuid := auth.uid(); v_state public.category_suggestion_model_state; v_expense public.expenses;
  v_expected integer; v_actual integer;
begin
  if v_user_id is null then raise exception 'AUTH_REQUIRED'; end if;
  insert into public.category_suggestion_model_state (user_id) values (v_user_id) on conflict (user_id) do nothing;
  select * into v_state from public.category_suggestion_model_state where user_id = v_user_id for update;
  if v_state.status = 'ready' then return jsonb_build_object('status', 'ready'); end if;
  update public.category_suggestion_model_state set status = 'initializing', updated_at = now() where user_id = v_user_id;
  delete from public.category_suggestion_feedback where user_id = v_user_id;
  delete from public.category_suggestion_signal_stats where user_id = v_user_id;
  for v_expense in select * from public.expenses where user_id = v_user_id and deleted_at is null and category_id is not null loop
    perform public.category_suggestion_v3_record_expense_raw(v_expense);
  end loop;
  select count(*) into v_expected from public.expenses where user_id = v_user_id and deleted_at is null and category_id is not null;
  select count(*) into v_actual from public.category_suggestion_feedback where user_id = v_user_id;
  if v_expected <> v_actual then raise exception 'CATEGORY_SUGGESTION_REBUILD_MISMATCH'; end if;
  update public.category_suggestion_model_state set status = 'ready', model_version = 3,
    initialized_at = now(), updated_at = now() where user_id = v_user_id;
  return jsonb_build_object('status', 'ready', 'feedbackCount', v_actual, 'modelVersion', 3);
exception when others then
  update public.category_suggestion_model_state set status = 'uninitialized', updated_at = now() where user_id = v_user_id;
  raise;
end;
$$;

create or replace function public.reset_category_suggestions_v3()
returns void
language plpgsql security definer set search_path = pg_catalog, public, extensions as $$
declare v_user_id uuid := auth.uid();
begin
  if v_user_id is null then raise exception 'AUTH_REQUIRED'; end if;
  insert into public.category_suggestion_model_state (user_id) values (v_user_id) on conflict (user_id) do nothing;
  perform 1 from public.category_suggestion_model_state where user_id = v_user_id for update;
  delete from public.category_suggestion_proposals where user_id = v_user_id;
  delete from public.category_suggestion_outcomes where user_id = v_user_id;
  delete from public.category_suggestion_feedback where user_id = v_user_id;
  delete from public.category_suggestion_signal_stats where user_id = v_user_id;
  update public.category_suggestion_model_state set status = 'uninitialized', initialized_at = null, updated_at = now()
  where user_id = v_user_id;
end;
$$;

create or replace function public.get_category_suggestion_v3(p_note text)
returns jsonb
language plpgsql security definer set search_path = pg_catalog, public, extensions as $$
declare v_user_id uuid := auth.uid(); v_status jsonb; v_normalized text; v_candidates jsonb; v_confidence text;
  v_proposal uuid; v_fingerprint text; v_recent integer;
begin
  if v_user_id is null then raise exception 'AUTH_REQUIRED'; end if;
  v_status := public.get_category_suggestion_status_v3();
  if not coalesce((v_status->>'enabled')::boolean, false) then
    return jsonb_build_object('status', 'disabled', 'confidence', 'none', 'candidates', '[]'::jsonb, 'modelVersion', 3);
  end if;
  if v_status->>'status' <> 'ready' then
    return jsonb_build_object('status', v_status->>'status', 'confidence', 'none', 'candidates', '[]'::jsonb, 'modelVersion', 3);
  end if;
  if p_note is null or char_length(p_note) > 500 then
    return jsonb_build_object('status', 'ready', 'confidence', 'none', 'candidates', '[]'::jsonb, 'modelVersion', 3);
  end if;
  v_normalized := public.category_suggestion_v2_normalize(p_note);
  if v_normalized = '' then return jsonb_build_object('status', 'ready', 'confidence', 'none', 'candidates', '[]'::jsonb, 'modelVersion', 3); end if;
  delete from public.category_suggestion_proposals where user_id = v_user_id and expires_at <= now();
  select count(*) into v_recent from public.category_suggestion_proposals where user_id = v_user_id and created_at >= now() - interval '1 minute';
  if v_recent >= 60 then
    return jsonb_build_object('status', 'ready', 'code', 'RATE_LIMITED', 'confidence', 'none', 'candidates', '[]'::jsonb, 'modelVersion', 3);
  end if;
  with signals as (
    select value->>'kind' as kind, value->>'key' as key from jsonb_array_elements(public.category_suggestion_v2_signals(v_user_id, p_note))
  ), aliases as (
    select a.category_id, 100::numeric as score, 'personal_alias'::text as source, 'alias'::text as reason_key
    from public.category_suggestion_aliases a join public.categories c on c.id = a.category_id
    where a.user_id = v_user_id and a.deleted_at is null and c.hidden_at is null and c.archived_at is null and c.merged_into_category_id is null
      and position(' ' || a.normalized_phrase || ' ' in ' ' || v_normalized || ' ') > 0
  ), learned as (
    select s.category_id,
      least(85::numeric, sum((case s.signal_kind when 'whole' then 50 when 'bigram' then 25 else 12 end)
        * least(1::numeric, ln(1 + s.observation_count)::numeric / ln(4)::numeric)
        * least(1::numeric, (s.weighted_count * exp((-ln(2)::numeric / 180) * greatest(0, extract(epoch from (now() - s.as_of)) / 86400))) / 3))
        + case when bool_or(s.signal_kind = 'whole' and s.observation_count >= 3 and (s.weighted_count * exp((-ln(2)::numeric / 180) * greatest(0, extract(epoch from (now() - s.as_of)) / 86400))) >= 2) then 25 else 0 end) as score,
      case when bool_or(s.signal_kind = 'whole' and s.observation_count >= 3 and (s.weighted_count * exp((-ln(2)::numeric / 180) * greatest(0, extract(epoch from (now() - s.as_of)) / 86400))) >= 2) then 'learned_phrase' else 'learned_pattern' end as source,
      case when bool_or(s.signal_kind = 'whole' and s.observation_count >= 3 and (s.weighted_count * exp((-ln(2)::numeric / 180) * greatest(0, extract(epoch from (now() - s.as_of)) / 86400))) >= 2) then 'learnedPhrase' else 'learning' end as reason_key
    from public.category_suggestion_signal_stats s join signals x on x.key = s.signal_key and x.kind = s.signal_kind
      join public.categories c on c.id = s.category_id
    where s.user_id = v_user_id and c.hidden_at is null and c.archived_at is null and c.merged_into_category_id is null
    group by s.category_id
  ), catalog_rules(intent, phrase) as (values
    ('food_drink','highlands coffee'),('food_drink','starbucks'),('food_drink','phuc long'),('food_drink','the coffee house'),('food_drink','kfc'),('food_drink','jollibee'),('food_drink','gong cha'),
    ('groceries','bach hoa xanh'),('groceries','winmart'),('groceries','winmart plus'),('groceries','coop food'),
    ('transport','xanh sm'),('transport','be bike'),('transport','be car'),('transport','mai linh'),('transport','vinasun'),
    ('utilities','dien luc'),('utilities','evn'),('utilities','cap nuoc'),('utilities','viettel telecom'),('utilities','vnpt'),('utilities','fpt telecom'),('utilities','mobifone'),
    ('housing','tien thue nha'),('housing','tien nha'),('housing','tien tro'),
    ('healthcare','benh vien'),('healthcare','phong kham'),('healthcare','nha thuoc long chau'),('healthcare','pharmacity'),('healthcare','an khang pharmacy')
  ), catalog as (
    select c.id as category_id, 65::numeric as score, 'catalog'::text as source, 'catalog'::text as reason_key
    from catalog_rules r join public.categories c on c.user_id = v_user_id and c.suggestion_intent = r.intent
    where c.hidden_at is null and c.archived_at is null and c.merged_into_category_id is null
      and position(' ' || r.phrase || ' ' in ' ' || v_normalized || ' ') > 0
  ), scored as (
    select distinct on (category_id) category_id, score, source, reason_key from (select * from aliases union all select * from learned union all select * from catalog) all_scores
    order by category_id, score desc, source
  ), ranked as (
    select *, lead(score) over (order by score desc, category_id) as next_score,
      row_number() over (order by score desc, category_id) as rn from scored
  ), allowed as (
    select *, case when source = 'personal_alias' then 'high'
      when score >= 65 and score - coalesce(next_score, 0) >= 20 and source in ('catalog','learned_phrase') then 'high'
      when score >= 35 and score - coalesce(next_score, 0) >= 10 then 'medium' else 'none' end as confidence
    from ranked
  )
  select coalesce(jsonb_agg(jsonb_build_object('categoryId', category_id, 'score', score, 'source', source, 'reasonKey', reason_key) order by score desc, category_id), '[]'::jsonb),
    coalesce((select confidence from allowed where rn = 1), 'none') into v_candidates, v_confidence
  from allowed where (select confidence from allowed where rn = 1) <> 'none' and rn <= 3;
  if v_confidence = 'none' or jsonb_array_length(v_candidates) = 0 then
    return jsonb_build_object('status', 'ready', 'confidence', 'none', 'candidates', '[]'::jsonb, 'modelVersion', 3);
  end if;
  delete from public.category_suggestion_proposals where id in (
    select id from public.category_suggestion_proposals where user_id = v_user_id order by created_at asc offset 99
  );
  v_fingerprint := public.category_suggestion_v2_key(v_user_id, 'proposal', v_normalized);
  insert into public.category_suggestion_proposals(user_id, normalized_note_fingerprint, candidates, confidence, expires_at)
  values (v_user_id, v_fingerprint, v_candidates, v_confidence, now() + interval '15 minutes') returning id into v_proposal;
  return jsonb_build_object('status', 'ready', 'proposalId', v_proposal, 'confidence', v_confidence, 'candidates', v_candidates, 'modelVersion', 3);
end;
$$;

create or replace function public.category_suggestion_v3_record_outcome(p_expense public.expenses, p_proposal_id uuid)
returns void
language plpgsql security definer set search_path = pg_catalog, public, extensions as $$
declare v_proposal public.category_suggestion_proposals; v_top uuid; v_source text; v_accepted boolean;
begin
  if p_proposal_id is null then return; end if;
  delete from public.category_suggestion_proposals where id = p_proposal_id and user_id = p_expense.user_id
    and expires_at > now() and normalized_note_fingerprint = public.category_suggestion_v2_key(p_expense.user_id, 'proposal', public.category_suggestion_v2_normalize(p_expense.note))
  returning * into v_proposal;
  if not found then return; end if;
  v_top := (v_proposal.candidates->0->>'categoryId')::uuid;
  v_source := v_proposal.candidates->0->>'source';
  select exists(select 1 from jsonb_array_elements(v_proposal.candidates) c where c->>'categoryId' = p_expense.category_id::text) into v_accepted;
  insert into public.category_suggestion_outcomes(expense_id, user_id, suggested_category_id, chosen_category_id, confidence, source, candidate_count, accepted, created_at, expires_at)
  values (p_expense.id, p_expense.user_id, v_top, p_expense.category_id, v_proposal.confidence, v_source,
    jsonb_array_length(v_proposal.candidates), v_accepted, now(), now() + interval '90 days') on conflict (expense_id) do nothing;
end;
$$;

create or replace function public.category_suggestion_v2_record_outcome(p_expense public.expenses, p_context jsonb)
returns void language plpgsql security definer set search_path = pg_catalog, public, extensions as $$ begin return; end; $$;

create or replace function public.save_expense_v3(p_expense_id uuid, p_amount numeric, p_category_id uuid, p_date date, p_timestamp bigint, p_note text, p_suggestion_proposal_id uuid default null)
returns public.expenses
language plpgsql security definer set search_path = pg_catalog, public, extensions as $$
declare v_user_id uuid := auth.uid(); v_expense public.expenses;
begin
  if v_user_id is null then raise exception 'AUTH_REQUIRED'; end if;
  if p_amount is null or p_amount <= 0 or p_category_id is null or p_date is null or p_timestamp is null then raise exception 'EXPENSE_INVALID'; end if;
  if not exists(select 1 from public.categories where id = p_category_id and user_id = v_user_id and hidden_at is null and archived_at is null and merged_into_category_id is null) then raise exception 'CATEGORY_NEEDS_REVIEW'; end if;
  select * into v_expense from public.expenses where id = p_expense_id and user_id = v_user_id for update;
  if found then return v_expense; end if;
  if exists(select 1 from public.expenses where id = p_expense_id) then raise exception 'EXPENSE_ID_NOT_OWNED'; end if;
  insert into public.expenses(id,user_id,amount,category_id,date,timestamp,note,created_at,updated_at,deleted_at)
  values(p_expense_id,v_user_id,p_amount,p_category_id,p_date,p_timestamp,coalesce(p_note,''),now(),now(),null) returning * into v_expense;
  perform public.category_suggestion_v3_record_outcome(v_expense, p_suggestion_proposal_id);
  return v_expense;
end;
$$;

create or replace function public.save_expenses_v3(p_expenses jsonb)
returns setof public.expenses
language plpgsql security invoker set search_path = pg_catalog, public, extensions as $$
declare v_item jsonb; v_expense public.expenses;
begin
  if auth.uid() is null then raise exception 'AUTH_REQUIRED'; end if;
  if jsonb_typeof(p_expenses) <> 'array' or jsonb_array_length(p_expenses) not between 1 and 100 then raise exception 'EXPENSE_BATCH_INVALID'; end if;
  for v_item in select value from jsonb_array_elements(p_expenses) loop
    v_expense := public.save_expense_v3((v_item->>'id')::uuid,(v_item->>'amount')::numeric,(v_item->>'categoryId')::uuid,(v_item->>'date')::date,(v_item->>'timestamp')::bigint,coalesce(v_item->>'note',''),nullif(v_item->>'suggestionProposalId','')::uuid);
    return next v_expense;
  end loop;
end;
$$;

create or replace function public.sync_offline_expense_draft_v3(p_expense_id uuid, p_amount numeric, p_category_id uuid, p_date date, p_timestamp bigint, p_note text, p_suggestion_proposal_id uuid default null)
returns jsonb
language plpgsql security invoker set search_path = pg_catalog, public, extensions as $$
declare v_user_id uuid := auth.uid(); v_existing public.expenses;
begin
  if v_user_id is null then raise exception 'AUTH_REQUIRED'; end if;
  perform pg_advisory_xact_lock(hashtextextended(v_user_id::text || ':' || p_expense_id::text, 0));
  if exists(select 1 from public.offline_expense_discards where user_id = v_user_id and expense_id = p_expense_id) then return jsonb_build_object('status','cancelled'); end if;
  select * into v_existing from public.expenses where id = p_expense_id and user_id = v_user_id;
  if found then return jsonb_build_object('status', case when v_existing.deleted_at is null then 'saved' else 'cancelled' end); end if;
  perform public.save_expense_v3(p_expense_id,p_amount,p_category_id,p_date,p_timestamp,p_note,p_suggestion_proposal_id);
  return jsonb_build_object('status','saved');
end;
$$;

create or replace function public.get_expense_report_summary_v2(p_filter jsonb, p_time_bucket text)
returns jsonb language plpgsql security invoker set search_path = pg_catalog, public, extensions as $$
declare v_user_id uuid := auth.uid(); v_start date := (p_filter->>'startDate')::date; v_end date := (p_filter->>'endDate')::date;
  v_search text := left(btrim(coalesce(p_filter->>'search','')),100); v_category uuid := nullif(p_filter->>'categoryId','')::uuid;
  v_min numeric := nullif(p_filter->>'minAmount','')::numeric; v_max numeric := nullif(p_filter->>'maxAmount','')::numeric; v_result jsonb;
begin
  if v_user_id is null then raise exception 'AUTH_REQUIRED'; end if;
  if v_start is null or v_end is null or v_start > v_end or p_time_bucket not in ('day','month') or v_min < 0 or v_max < 0 or (v_min is not null and v_max is not null and v_min > v_max) then raise exception 'REPORT_FILTER_INVALID'; end if;
  if v_category is not null and not exists(select 1 from public.categories where id=v_category and user_id=v_user_id) then raise exception 'REPORT_CATEGORY_INVALID'; end if;
  with filtered as (
    select e.* from public.expenses e left join public.categories c on c.id=e.category_id
    where e.user_id=v_user_id and e.deleted_at is null and e.date between v_start and v_end
      and (v_category is null or e.category_id=v_category) and (v_min is null or e.amount>=v_min) and (v_max is null or e.amount<=v_max)
      and (v_search='' or position(lower(v_search) in lower(coalesce(e.note,'')))>0 or position(lower(v_search) in lower(coalesce(c.name,'')))>0)
  ), category_totals as (select category_id, sum(amount) amount from filtered group by category_id), time_totals as (
    select case when p_time_bucket='month' then to_char(date_trunc('month', date)::date,'YYYY-MM') else date::text end bucket, sum(amount) amount from filtered group by 1
  ), totals as (select coalesce(sum(amount),0) total_amount, coalesce(max(amount),0) largest_amount, count(*) transaction_count from filtered)
  select jsonb_build_object('totalAmount',(select total_amount from totals),'largestAmount',(select largest_amount from totals),'transactionCount',(select transaction_count from totals),
    'categoryTotals',coalesce((select jsonb_agg(jsonb_build_object('categoryId',category_id,'amount',amount) order by amount desc,category_id) from category_totals),'[]'::jsonb),
    'timeTotals',coalesce((select jsonb_agg(jsonb_build_object('bucket',bucket,'amount',amount) order by bucket) from time_totals),'[]'::jsonb),
    'populatedBucketCount',(select count(*) from time_totals),'inclusivePeriodDays',(v_end-v_start+1)) into v_result;
  return v_result;
end;
$$;

create or replace function public.get_expense_report_page_v2(p_filter jsonb, p_sort text, p_page integer, p_page_size integer)
returns jsonb language plpgsql security invoker set search_path = pg_catalog, public, extensions as $$
declare v_user_id uuid := auth.uid(); v_start date := (p_filter->>'startDate')::date; v_end date := (p_filter->>'endDate')::date;
  v_search text := left(btrim(coalesce(p_filter->>'search','')),100); v_category uuid := nullif(p_filter->>'categoryId','')::uuid;
  v_min numeric := nullif(p_filter->>'minAmount','')::numeric; v_max numeric := nullif(p_filter->>'maxAmount','')::numeric; v_result jsonb;
begin
  if v_user_id is null then raise exception 'AUTH_REQUIRED'; end if;
  if v_start is null or v_end is null or v_start>v_end or p_page<1 or p_page_size not between 1 and 50 or p_sort not in ('newest','oldest','amount_desc','amount_asc','category_az','note_az') or v_min<0 or v_max<0 or (v_min is not null and v_max is not null and v_min>v_max) then raise exception 'REPORT_FILTER_INVALID'; end if;
  with filtered as (
    select e.*, public.category_suggestion_v2_normalize(coalesce(c.name,'')) category_sort, public.category_suggestion_v2_normalize(coalesce(e.note,'')) note_sort
    from public.expenses e left join public.categories c on c.id=e.category_id
    where e.user_id=v_user_id and e.deleted_at is null and e.date between v_start and v_end and (v_category is null or e.category_id=v_category)
      and (v_min is null or e.amount>=v_min) and (v_max is null or e.amount<=v_max)
      and (v_search='' or position(lower(v_search) in lower(coalesce(e.note,'')))>0 or position(lower(v_search) in lower(coalesce(c.name,'')))>0)
  ), ordered as (
    select *, count(*) over() total_count from filtered order by
      case when p_sort='newest' then timestamp end desc, case when p_sort='oldest' then timestamp end asc,
      case when p_sort='amount_desc' then amount end desc, case when p_sort='amount_asc' then amount end asc,
      case when p_sort='category_az' then category_sort end asc, case when p_sort='note_az' then note_sort end asc,
      timestamp desc, created_at desc, id desc
  ), paged as (select * from ordered limit p_page_size offset ((p_page-1)*p_page_size))
  select jsonb_build_object('rows',coalesce(jsonb_agg(jsonb_build_object('id',id,'user_id',user_id,'amount',amount,'category_id',category_id,'date',date,'timestamp',timestamp,'note',note,'created_at',created_at,'updated_at',updated_at,'deleted_at',deleted_at) order by row_number),'[]'::jsonb),
    'totalCount',coalesce(max(total_count),0),'page',p_page,'pageSize',p_page_size) into v_result from (select p.*, row_number() over() from paged p) numbered;
  return v_result;
end;
$$;

create or replace function public.get_expense_comparison_summary_v2(p_current_filter jsonb, p_comparison_filter jsonb)
returns jsonb language plpgsql security invoker set search_path = pg_catalog, public, extensions as $$
begin
  return jsonb_build_object('current',public.get_expense_report_summary_v2(p_current_filter,'day'),'comparison',public.get_expense_report_summary_v2(p_comparison_filter,'day'));
end;
$$;

create or replace function public.purge_expired_category_suggestion_state_v3()
returns jsonb language plpgsql security definer set search_path = pg_catalog, public, extensions as $$
declare v_proposals integer; v_outcomes integer;
begin
  delete from public.category_suggestion_proposals where expires_at <= now(); get diagnostics v_proposals = row_count;
  delete from public.category_suggestion_outcomes where expires_at <= now(); get diagnostics v_outcomes = row_count;
  return jsonb_build_object('proposals',v_proposals,'outcomes',v_outcomes);
end;
$$;

create index if not exists expenses_active_user_date_timestamp_idx on public.expenses(user_id, date, timestamp desc, created_at desc, id desc) where deleted_at is null;
create index if not exists expenses_active_user_category_date_idx on public.expenses(user_id, category_id, date) where deleted_at is null;

revoke all on function public.update_monthly_budget(numeric) from public, anon, authenticated;
revoke all on function public.get_category_suggestion_status_v3() from public, anon, authenticated;
revoke all on function public.initialize_category_suggestions_v3() from public, anon, authenticated;
revoke all on function public.reset_category_suggestions_v3() from public, anon, authenticated;
revoke all on function public.get_category_suggestion_v3(text) from public, anon, authenticated;
revoke all on function public.save_expense_v3(uuid,numeric,uuid,date,bigint,text,uuid) from public, anon, authenticated;
revoke all on function public.save_expenses_v3(jsonb) from public, anon, authenticated;
revoke all on function public.sync_offline_expense_draft_v3(uuid,numeric,uuid,date,bigint,text,uuid) from public, anon, authenticated;
revoke all on function public.get_expense_report_summary_v2(jsonb,text) from public, anon, authenticated;
revoke all on function public.get_expense_report_page_v2(jsonb,text,integer,integer) from public, anon, authenticated;
revoke all on function public.get_expense_comparison_summary_v2(jsonb,jsonb) from public, anon, authenticated;
revoke all on function public.purge_expired_category_suggestion_state_v3() from public, anon, authenticated;
revoke all on table public.category_suggestion_feedback from public, anon, authenticated;
revoke all on table public.category_suggestion_signal_stats from public, anon, authenticated;
revoke all on table public.category_suggestion_outcomes from public, anon, authenticated;
grant execute on function public.update_monthly_budget(numeric) to authenticated;
grant execute on function public.get_category_suggestion_status_v3() to authenticated;
grant execute on function public.initialize_category_suggestions_v3() to authenticated;
grant execute on function public.reset_category_suggestions_v3() to authenticated;
grant execute on function public.get_category_suggestion_v3(text) to authenticated;
grant execute on function public.save_expense_v3(uuid,numeric,uuid,date,bigint,text,uuid) to authenticated;
grant execute on function public.save_expenses_v3(jsonb) to authenticated;
grant execute on function public.sync_offline_expense_draft_v3(uuid,numeric,uuid,date,bigint,text,uuid) to authenticated;
grant execute on function public.get_expense_report_summary_v2(jsonb,text) to authenticated;
grant execute on function public.get_expense_report_page_v2(jsonb,text,integer,integer) to authenticated;
grant execute on function public.get_expense_comparison_summary_v2(jsonb,jsonb) to authenticated;

-- Cached V2 tabs remain safe during the 30-day compatibility window.  Their
-- client-supplied telemetry is deliberately ignored; their initialization is
-- redirected to the server-owned V3 lifecycle.
create or replace function public.initialize_category_suggestions_v2()
returns jsonb language plpgsql security definer set search_path = pg_catalog, public, extensions as $$
declare v_result jsonb;
begin
  if auth.uid() is null then raise exception 'AUTH_REQUIRED'; end if;
  v_result := public.initialize_category_suggestions_v3();
  update public.profiles set category_suggestions_v2_initialized_at = now(), category_suggestions_v2_model_version = 3 where id = auth.uid();
  return v_result;
end;
$$;

create or replace function public.reset_category_suggestions_v2()
returns void language plpgsql security definer set search_path = pg_catalog, public, extensions as $$
begin
  if auth.uid() is null then raise exception 'AUTH_REQUIRED'; end if;
  perform public.reset_category_suggestions_v3();
  update public.profiles set category_suggestions_v2_initialized_at = null, category_suggestions_v2_model_version = 3 where id = auth.uid();
end;
$$;

revoke all on function public.category_suggestion_v3_state_is_ready(uuid) from public, anon, authenticated;
revoke all on function public.category_suggestion_v3_create_model_state() from public, anon, authenticated;
revoke all on function public.category_suggestion_v2_record_expense(public.expenses) from public, anon, authenticated;
revoke all on function public.category_suggestion_v2_remove_expense(uuid) from public, anon, authenticated;
revoke all on function public.category_suggestion_v3_record_outcome(public.expenses,uuid) from public, anon, authenticated;
revoke all on function public.category_suggestion_v2_record_outcome(public.expenses,jsonb) from public, anon, authenticated;
revoke all on function public.initialize_category_suggestions_v2() from public, anon;
revoke all on function public.reset_category_suggestions_v2() from public, anon;
grant execute on function public.initialize_category_suggestions_v2() to authenticated;
grant execute on function public.reset_category_suggestions_v2() to authenticated;

commit;
