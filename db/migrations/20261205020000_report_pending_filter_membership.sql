-- Report which pending UUIDs contributed to the same filtered totals.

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
      jsonb_build_object(
        'savedPendingIds', coalesce((select jsonb_agg(id order by id) from saved_pending), '[]'::jsonb),
        'includedPendingIds', coalesce((
          select jsonb_agg(distinct f.id order by f.id)
          from filtered f join pending_ids p on p.id = f.id
        ), '[]'::jsonb)
      )
      else '{}'::jsonb end into v_result;
  return v_result;
end;
$$;
