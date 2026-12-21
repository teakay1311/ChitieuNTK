-- Replace functions in place to preserve existing RPC grants and signatures.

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
    return jsonb_build_object('status', case when v_existing.deleted_at is null then 'saved' else 'cancelled' end);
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

create or replace function public.get_category_suggestion_status_v3()
returns jsonb
language plpgsql security definer set search_path = pg_catalog, public, extensions as $$
declare v_user_id uuid := auth.uid(); v_enabled boolean; v_state public.category_suggestion_model_state; v_stats_revision jsonb;
begin
  if v_user_id is null then raise exception 'AUTH_REQUIRED'; end if;
  select enabled into v_enabled from public.app_feature_flags where key = 'category_suggestions_v3';
  insert into public.category_suggestion_model_state (user_id) values (v_user_id) on conflict (user_id) do nothing;
  select * into v_state from public.category_suggestion_model_state where user_id = v_user_id;
  if v_enabled and v_state.status = 'ready' then
    select jsonb_build_array(max(updated_at), count(*)) into v_stats_revision
    from public.category_suggestion_signal_stats where user_id = v_user_id;
  end if;
  return jsonb_build_object('enabled', coalesce(v_enabled, false), 'status', v_state.status,
    'modelVersion', 3, 'statsRevision', jsonb_build_array(v_state.updated_at, v_stats_revision)::text);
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
  perform 1 from public.category_suggestion_model_state where user_id = v_user_id and status = 'ready' for update;
  if not found then
    return jsonb_build_object('status', 'uninitialized', 'confidence', 'none', 'candidates', '[]'::jsonb, 'modelVersion', 3);
  end if;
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
    select id from public.category_suggestion_proposals where user_id = v_user_id order by created_at desc, id desc offset 99
  );
  v_fingerprint := public.category_suggestion_v2_key(v_user_id, 'proposal', v_normalized);
  insert into public.category_suggestion_proposals(user_id, normalized_note_fingerprint, candidates, confidence, expires_at)
  values (v_user_id, v_fingerprint, v_candidates, v_confidence, now() + interval '15 minutes') returning id into v_proposal;
  return jsonb_build_object('status', 'ready', 'proposalId', v_proposal, 'confidence', v_confidence, 'candidates', v_candidates, 'modelVersion', 3);
end;
$$;

create or replace function public.get_expense_report_summary_v2(p_filter jsonb, p_time_bucket text)
returns jsonb language plpgsql stable security invoker set search_path = pg_catalog, public, extensions as $$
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
  ), pending_ids as (
    select value::uuid as id
    from jsonb_array_elements_text(case when jsonb_typeof(p_filter->'pendingIds') = 'array' then p_filter->'pendingIds' else '[]'::jsonb end)
    where value ~* '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$'
  ), saved_pending as (
    select distinct e.id from pending_ids p join public.expenses e on e.id = p.id where e.user_id = v_user_id
  ), category_totals as (select category_id, sum(amount) amount from filtered group by category_id), time_totals as (
    select case when p_time_bucket='month' then to_char(date_trunc('month', date)::date,'YYYY-MM') else date::text end bucket, sum(amount) amount from filtered group by 1
  ), totals as (select coalesce(sum(amount),0) total_amount, coalesce(max(amount),0) largest_amount, count(*) transaction_count from filtered)
  select jsonb_build_object('totalAmount',(select total_amount from totals),'largestAmount',(select largest_amount from totals),'transactionCount',(select transaction_count from totals),
    'categoryTotals',coalesce((select jsonb_agg(jsonb_build_object('categoryId',category_id,'amount',amount) order by amount desc,category_id) from category_totals),'[]'::jsonb),
    'timeTotals',coalesce((select jsonb_agg(jsonb_build_object('bucket',bucket,'amount',amount) order by bucket) from time_totals),'[]'::jsonb),
    'populatedBucketCount',(select count(*) from time_totals),'inclusivePeriodDays',(v_end-v_start+1))
    || case when p_filter ? 'pendingIds' then
      jsonb_build_object('savedPendingIds',coalesce((select jsonb_agg(id order by id) from saved_pending),'[]'::jsonb))
      else '{}'::jsonb end into v_result;
  return v_result;
end;
$$;

create or replace function public.get_expense_report_page_v2(p_filter jsonb, p_sort text, p_page integer, p_page_size integer)
returns jsonb language plpgsql stable security invoker set search_path = pg_catalog, public, extensions as $$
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
    select *, row_number() over (order by
      case when p_sort='newest' then timestamp end desc, case when p_sort='oldest' then timestamp end asc,
      case when p_sort='amount_desc' then amount end desc, case when p_sort='amount_asc' then amount end asc,
      case when p_sort='category_az' then category_sort end asc, case when p_sort='note_az' then note_sort end asc,
      timestamp desc, created_at desc, id desc) as ordinal from filtered
  ), paged as (select * from ordered order by ordinal limit p_page_size offset ((p_page-1)*p_page_size))
  select jsonb_build_object('rows',coalesce(jsonb_agg(jsonb_build_object('id',id,'user_id',user_id,'amount',amount,'category_id',category_id,'date',date,'timestamp',timestamp,'note',note,'created_at',created_at,'updated_at',updated_at,'deleted_at',deleted_at) order by ordinal),'[]'::jsonb),
    'totalCount',(select count(*) from filtered),'page',p_page,'pageSize',p_page_size)
    || case when p_filter ? 'timeBucket' then
      jsonb_build_object('summary',public.get_expense_report_summary_v2(p_filter,p_filter->>'timeBucket'))
      else '{}'::jsonb end
    into v_result from paged;
  return v_result;
end;
$$;

create or replace function public.get_expense_comparison_summary_v2(p_current_filter jsonb, p_comparison_filter jsonb)
returns jsonb language plpgsql stable security invoker set search_path = pg_catalog, public, extensions as $$
begin
  return jsonb_build_object('current',public.get_expense_report_summary_v2(p_current_filter,'day'),'comparison',public.get_expense_report_summary_v2(p_comparison_filter,'day'));
end;
$$;
