-- Scoped reliability fixes; preserve existing RPC signatures and grants.

create or replace function public.category_suggestion_v2_expenses_after()
returns trigger
language plpgsql security definer set search_path = pg_catalog, public, extensions as $$
begin
  if tg_op = 'UPDATE' then
    if not (old.note is distinct from new.note
      or old.category_id is distinct from new.category_id
      or old.date is distinct from new.date
      or old.deleted_at is distinct from new.deleted_at) then return new; end if;
  end if;
  if new.deleted_at is null and new.category_id is not null then
    perform public.category_suggestion_v2_record_expense(new);
  end if;
  return new;
end;
$$;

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
  if v_count <= 0 then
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

-- Outcome classifications remain after category deletion; expenses retain RESTRICT.
do $fk$
declare v_constraint record;
begin
  for v_constraint in
    select c.conrelid::regclass as target_table, c.conname
    from pg_constraint c
    join pg_attribute a on a.attrelid=c.conrelid and c.conkey=array[a.attnum]::smallint[]
    where c.contype='f' and c.confrelid='public.categories'::regclass
      and ((c.conrelid='public.category_suggestion_aliases'::regclass and a.attname='category_id')
        or (c.conrelid='public.category_suggestion_outcomes'::regclass and a.attname in ('suggested_category_id','chosen_category_id')))
  loop execute format('alter table %s drop constraint %I',v_constraint.target_table,v_constraint.conname); end loop;
end;
$fk$;
alter table public.category_suggestion_aliases
  add constraint category_suggestion_aliases_category_id_fkey foreign key(category_id) references public.categories(id) on delete cascade;
alter table public.category_suggestion_outcomes
  alter column suggested_category_id drop not null,
  alter column chosen_category_id drop not null,
  add constraint category_suggestion_outcomes_suggested_category_id_fkey foreign key(suggested_category_id) references public.categories(id) on delete set null,
  add constraint category_suggestion_outcomes_chosen_category_id_fkey foreign key(chosen_category_id) references public.categories(id) on delete set null;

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
  perform 1 from public.categories where id=v_top and user_id=p_expense.user_id for key share;
  if not found then return; end if;
  v_source := v_proposal.candidates->0->>'source';
  select exists(select 1 from jsonb_array_elements(v_proposal.candidates) c where c->>'categoryId' = p_expense.category_id::text) into v_accepted;
  insert into public.category_suggestion_outcomes(expense_id, user_id, suggested_category_id, chosen_category_id, confidence, source, candidate_count, accepted, created_at, expires_at)
  values (p_expense.id, p_expense.user_id, v_top, p_expense.category_id, v_proposal.confidence, v_source,
    jsonb_array_length(v_proposal.candidates), v_accepted, now(), now() + interval '90 days') on conflict (expense_id) do nothing;
end;
$$;

create or replace function public.merge_category(p_source_id uuid, p_target_id uuid)
returns public.categories
language plpgsql security invoker set search_path = public as $$
declare v_user_id uuid := auth.uid(); v_source public.categories; v_target public.categories; v_constraint text; begin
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
  if v_target.suggestion_intent is null and v_source.suggestion_intent is not null
    and not exists(select 1 from public.categories where user_id=v_user_id and id<>p_target_id
      and suggestion_intent=v_source.suggestion_intent and hidden_at is null
      and archived_at is null and merged_into_category_id is null) then
    begin
      update public.categories set suggestion_intent=v_source.suggestion_intent where id=p_target_id;
    exception when unique_violation then
      get stacked diagnostics v_constraint=constraint_name;
      if v_constraint<>'categories_one_active_suggestion_intent_idx' then raise; end if;
    end;
  end if;
  return v_source;
end;
$$;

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
  return v_expense;
end;
$$;

create or replace function public.save_expenses_v2(p_expenses jsonb)
returns setof public.expenses
language plpgsql security invoker set search_path = pg_catalog, public, extensions as $$
declare v_item jsonb; v_expense public.expenses; begin
  if auth.uid() is null then raise exception 'AUTH_REQUIRED'; end if;
  if jsonb_typeof(p_expenses) is distinct from 'array' or jsonb_array_length(p_expenses) = 0 or jsonb_array_length(p_expenses) > 100 then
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

create or replace function public.save_expenses_v3(p_expenses jsonb)
returns setof public.expenses
language plpgsql security invoker set search_path = pg_catalog, public, extensions as $$
declare v_item jsonb; v_expense public.expenses;
begin
  if auth.uid() is null then raise exception 'AUTH_REQUIRED'; end if;
  if jsonb_typeof(p_expenses) is distinct from 'array' or jsonb_array_length(p_expenses) not between 1 and 100 then raise exception 'EXPENSE_BATCH_INVALID'; end if;
  for v_item in select value from jsonb_array_elements(p_expenses) loop
    v_expense := public.save_expense_v3((v_item->>'id')::uuid,(v_item->>'amount')::numeric,(v_item->>'categoryId')::uuid,(v_item->>'date')::date,(v_item->>'timestamp')::bigint,coalesce(v_item->>'note',''),nullif(v_item->>'suggestionProposalId','')::uuid);
    return next v_expense;
  end loop;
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

  if p_expense_id is null then raise exception 'OFFLINE_DRAFT_INVALID'; end if;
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
  if p_expense_id is null then raise exception 'OFFLINE_DRAFT_INVALID'; end if;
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
  if p_expense_id is null then raise exception 'OFFLINE_DRAFT_INVALID'; end if;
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

  if p_expense_id is null then raise exception 'OFFLINE_DRAFT_INVALID'; end if;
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
  if p_operation_id is null then raise exception 'IMPORT_OPERATION_INVALID'; end if;
  perform pg_advisory_xact_lock(hashtextextended(v_user_id::text, 0));
  if p_resolution is null or p_resolution not in ('import_all', 'skip_duplicates') then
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

  if jsonb_typeof(p_rows) is distinct from 'array' or jsonb_array_length(p_rows) = 0 then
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

-- The existing non-suggestion caller inserts directly; enforce the same cancel
-- barrier for every INSERT. Explicit Trash restore is UPDATE and stays intact.
create or replace function public.enforce_expense_discard_on_insert()
returns trigger language plpgsql security invoker set search_path = pg_catalog, public as $$
begin
  perform pg_advisory_xact_lock(hashtextextended(new.user_id::text || ':' || new.id::text, 0));
  if exists(select 1 from public.offline_expense_discards where user_id=new.user_id and expense_id=new.id) then
    raise exception 'EXPENSE_CANCELLED';
  end if;
  return new;
end;
$$;
revoke all on function public.enforce_expense_discard_on_insert() from public, anon, authenticated;
drop trigger if exists expenses_discard_guard on public.expenses;
create trigger expenses_discard_guard before insert on public.expenses
  for each row execute function public.enforce_expense_discard_on_insert();
