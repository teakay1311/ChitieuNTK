-- Opt-in transaction-local receipt proof; preserve business validation, locks, signatures and ACL.

create or replace function public.save_expense_v2(
  p_expense_id uuid, p_amount numeric, p_category_id uuid, p_date date, p_timestamp bigint, p_note text, p_suggestion_context jsonb default null
)
returns public.expenses
language plpgsql security definer set search_path = pg_catalog, public, extensions as $$
declare v_user_id uuid := auth.uid(); v_expense public.expenses; begin
  if v_user_id is null then raise exception 'AUTH_REQUIRED'; end if;
  if p_expense_id is null or p_amount is null or p_amount <= 0 or p_category_id is null or p_date is null or p_timestamp is null then
    raise exception 'EXPENSE_INVALID';
  end if;
  perform pg_advisory_xact_lock(hashtextextended(v_user_id::text || ':' || p_expense_id::text, 0));
  select * into v_expense from public.expenses
  where id = p_expense_id and user_id = v_user_id
  for update;
  if found then
    if v_expense.deleted_at is null and
      (v_expense.amount,v_expense.category_id,v_expense.date,coalesce(v_expense.note,''))
      is distinct from (p_amount,p_category_id,p_date,coalesce(p_note,'')) then
      raise exception 'OFFLINE_DRAFT_CONFLICT';
    end if;
    if current_setting('ntk.save_receipt_requested', true) = '1' then
      perform set_config('ntk.save_receipt_version', '1', true);
    end if;
    return v_expense;
  end if;
  if exists (select 1 from public.expenses where id = p_expense_id) then
    raise exception 'EXPENSE_ID_NOT_OWNED';
  end if;
  if exists(select 1 from public.offline_expense_discards where user_id=v_user_id and expense_id=p_expense_id) then
    raise exception 'EXPENSE_CANCELLED';
  end if;
  if not exists (select 1 from public.categories where id = p_category_id and user_id = v_user_id
    and hidden_at is null and archived_at is null and merged_into_category_id is null) then
    raise exception 'CATEGORY_NEEDS_REVIEW';
  end if;
  insert into public.expenses(id, user_id, amount, category_id, date, timestamp, note, created_at, updated_at, deleted_at)
  values (p_expense_id, v_user_id, p_amount, p_category_id, p_date, p_timestamp, coalesce(p_note, ''), now(), now(), null)
  returning * into v_expense;
  perform public.category_suggestion_v2_record_outcome(v_expense, p_suggestion_context);
  if current_setting('ntk.save_receipt_requested', true) = '1' then
    perform set_config('ntk.save_receipt_version', '1', true);
    perform set_config('ntk.save_receipt_created_ids',
      (current_setting('ntk.save_receipt_created_ids')::jsonb || jsonb_build_array(p_expense_id::text))::text, true);
  end if;
  return v_expense;
end;
$$;

create or replace function public.save_expense_v3(p_expense_id uuid, p_amount numeric, p_category_id uuid, p_date date, p_timestamp bigint, p_note text, p_suggestion_proposal_id uuid default null)
returns public.expenses
language plpgsql security definer set search_path = pg_catalog, public, extensions as $$
declare v_user_id uuid := auth.uid(); v_expense public.expenses;
begin
  if v_user_id is null then raise exception 'AUTH_REQUIRED'; end if;
  if p_expense_id is null or p_amount is null or p_amount <= 0 or p_category_id is null or p_date is null or p_timestamp is null then raise exception 'EXPENSE_INVALID'; end if;
  perform pg_advisory_xact_lock(hashtextextended(v_user_id::text || ':' || p_expense_id::text, 0));
  select * into v_expense from public.expenses where id = p_expense_id and user_id = v_user_id for update;
  if found then
    if v_expense.deleted_at is null and
      (v_expense.amount,v_expense.category_id,v_expense.date,coalesce(v_expense.note,''))
      is distinct from (p_amount,p_category_id,p_date,coalesce(p_note,'')) then
      raise exception 'OFFLINE_DRAFT_CONFLICT';
    end if;
    if current_setting('ntk.save_receipt_requested', true) = '1' then
      perform set_config('ntk.save_receipt_version', '1', true);
    end if;
    return v_expense;
  end if;
  if exists(select 1 from public.expenses where id = p_expense_id) then raise exception 'EXPENSE_ID_NOT_OWNED'; end if;
  if exists(select 1 from public.offline_expense_discards where user_id=v_user_id and expense_id=p_expense_id) then
    raise exception 'EXPENSE_CANCELLED';
  end if;
  if not exists(select 1 from public.categories where id = p_category_id and user_id = v_user_id and hidden_at is null and archived_at is null and merged_into_category_id is null) then raise exception 'CATEGORY_NEEDS_REVIEW'; end if;
  insert into public.expenses(id,user_id,amount,category_id,date,timestamp,note,created_at,updated_at,deleted_at)
  values(p_expense_id,v_user_id,p_amount,p_category_id,p_date,p_timestamp,coalesce(p_note,''),now(),now(),null) returning * into v_expense;
  perform public.category_suggestion_v3_record_outcome(v_expense, p_suggestion_proposal_id);
  if current_setting('ntk.save_receipt_requested', true) = '1' then
    perform set_config('ntk.save_receipt_version', '1', true);
    perform set_config('ntk.save_receipt_created_ids',
      (current_setting('ntk.save_receipt_created_ids')::jsonb || jsonb_build_array(p_expense_id::text))::text, true);
  end if;
  return v_expense;
end;
$$;
