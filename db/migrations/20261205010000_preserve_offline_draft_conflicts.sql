-- Preserve UUID idempotency while rejecting differing contents for an active expense.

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

  select * into v_existing
  from public.expenses
  where id = p_expense_id and user_id = v_user_id;

  if found then
    if v_existing.deleted_at is not null then
      return jsonb_build_object('status', 'cancelled');
    end if;
    if (v_existing.amount, v_existing.category_id, v_existing.date, coalesce(v_existing.note, ''))
      is distinct from (p_amount, p_category_id, p_date, coalesce(p_note, '')) then
      raise exception 'OFFLINE_DRAFT_CONFLICT';
    end if;
    return jsonb_build_object('status', 'saved');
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

  insert into public.expenses (
    id, user_id, amount, category_id, date, timestamp, note, created_at, updated_at, deleted_at
  ) values (
    p_expense_id, v_user_id, p_amount, p_category_id, p_date, p_timestamp, coalesce(p_note, ''), now(), now(), null
  );

  return jsonb_build_object('status', 'saved');
end;
$$;

create or replace function public.sync_offline_expense_draft_v2(
  p_expense_id uuid, p_amount numeric, p_category_id uuid, p_date date, p_timestamp bigint, p_note text, p_suggestion_context jsonb default null
)
returns jsonb
language plpgsql security invoker set search_path = pg_catalog, public, extensions as $$
declare
  v_user_id uuid := auth.uid();
  v_existing public.expenses;
begin
  if v_user_id is null then raise exception 'AUTH_REQUIRED'; end if;
  perform pg_advisory_xact_lock(hashtextextended(v_user_id::text || ':' || p_expense_id::text, 0));
  if exists (select 1 from public.offline_expense_discards where user_id = v_user_id and expense_id = p_expense_id) then
    return jsonb_build_object('status', 'cancelled');
  end if;

  select * into v_existing from public.expenses where id = p_expense_id and user_id = v_user_id;
  if not found then
    v_existing := public.save_expense_v2(p_expense_id, p_amount, p_category_id, p_date, p_timestamp, p_note, p_suggestion_context);
  end if;
  if v_existing.deleted_at is not null then
    return jsonb_build_object('status', 'cancelled');
  end if;
  if (v_existing.amount, v_existing.category_id, v_existing.date, coalesce(v_existing.note, ''))
    is distinct from (p_amount, p_category_id, p_date, coalesce(p_note, '')) then
    raise exception 'OFFLINE_DRAFT_CONFLICT';
  end if;
  return jsonb_build_object('status', 'saved');
end;
$$;

create or replace function public.sync_offline_expense_draft_v3(p_expense_id uuid, p_amount numeric, p_category_id uuid, p_date date, p_timestamp bigint, p_note text, p_suggestion_proposal_id uuid default null)
returns jsonb
language plpgsql security invoker set search_path = pg_catalog, public, extensions as $$
declare
  v_user_id uuid := auth.uid();
  v_existing public.expenses;
begin
  if v_user_id is null then raise exception 'AUTH_REQUIRED'; end if;
  perform pg_advisory_xact_lock(hashtextextended(v_user_id::text || ':' || p_expense_id::text, 0));
  if exists (select 1 from public.offline_expense_discards where user_id = v_user_id and expense_id = p_expense_id) then
    return jsonb_build_object('status', 'cancelled');
  end if;

  select * into v_existing from public.expenses where id = p_expense_id and user_id = v_user_id;
  if not found then
    v_existing := public.save_expense_v3(p_expense_id, p_amount, p_category_id, p_date, p_timestamp, p_note, p_suggestion_proposal_id);
  end if;
  if v_existing.deleted_at is not null then
    return jsonb_build_object('status', 'cancelled');
  end if;
  if (v_existing.amount, v_existing.category_id, v_existing.date, coalesce(v_existing.note, ''))
    is distinct from (p_amount, p_category_id, p_date, coalesce(p_note, '')) then
    raise exception 'OFFLINE_DRAFT_CONFLICT';
  end if;
  return jsonb_build_object('status', 'saved');
end;
$$;
