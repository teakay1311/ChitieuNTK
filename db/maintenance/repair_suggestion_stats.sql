-- Operator-only repair after verified write freeze and durable backup.
-- Never use setup.ts, reset/initialize RPCs, or this file as a deployment migration.
begin;
set local lock_timeout = '10s';
set local statement_timeout = '30s';
do $repair$
declare
  started timestamptz := clock_timestamp();
  fixed_at timestamptz;
  source_day date;
  repaired integer;
  source_before jsonb;
  source_after jsonb;
begin
  if current_setting('chitieu.maintenance_verified', true) is distinct from 'on'
    or current_setting('chitieu.backup_verified', true) is distinct from 'on' then
    raise exception 'REPAIR_REQUIRES_VERIFIED_FREEZE_AND_DURABLE_BACKUP';
  end if;
  if not exists (select 1 from pg_proc where oid='public.get_category_suggestion_status_v3()'::regprocedure
    and provolatile='s' and prosrc not ilike '%insert into%') then
    raise exception 'REPAIR_REQUIRES_READ_ONLY_STATUS';
  end if;
  lock table public.profiles in share row exclusive mode;
  lock table public.categories in share row exclusive mode;
  lock table public.expenses in share row exclusive mode;
  lock table public.offline_expense_discards in share row exclusive mode;
  lock table public.category_suggestion_aliases in share row exclusive mode;
  lock table public.category_suggestion_model_state in share row exclusive mode;
  lock table public.category_suggestion_feedback in share row exclusive mode;
  lock table public.category_suggestion_signal_stats in share row exclusive mode;
  lock table public.category_suggestion_proposals in share row exclusive mode;
  lock table public.category_suggestion_outcomes in share row exclusive mode;
  fixed_at := clock_timestamp();
  source_day := fixed_at::date;
  if exists(select 1 from public.category_suggestion_model_state where status='ready' and model_version<>3) then
    raise exception 'REPAIR_SIGNAL_VERSION_NOT_SUPPORTED';
  end if;

  -- Only V3-ready users participate; generation is the same helper used by V3 writes.
  create temp table repair_expected_feedback on commit drop as
    select e.id as expense_id, e.user_id, e.category_id, e.date as expense_date,
      public.category_suggestion_v2_signals(e.user_id,e.note) as signals
    from public.expenses e join public.category_suggestion_model_state m on m.user_id=e.user_id
    where m.status='ready' and m.model_version=3 and e.deleted_at is null and e.category_id is not null;
  create temp table repair_expected_stats on commit drop as
    select f.user_id,f.category_id,s->>'kind' as signal_kind,s->>'key' as signal_key,
      count(*)::integer as observation_count,
      sum(round(exp((-ln(2)::numeric/180)*greatest(0,source_day-f.expense_date)),8)) as weighted_count,
      max(f.expense_date) as last_expense_date
    from repair_expected_feedback f cross join lateral jsonb_array_elements(f.signals) s
    group by f.user_id,f.category_id,s->>'kind',s->>'key';
  create temp table repair_candidates(user_id uuid primary key) on commit drop;
  insert into repair_candidates
    select distinct m.user_id from public.category_suggestion_model_state m
    where m.status='ready' and m.model_version=3 and (
      exists(select 1 from repair_expected_feedback e full join public.category_suggestion_feedback f using(expense_id)
        where (e.user_id=m.user_id or f.user_id=m.user_id)
          and (e.expense_id is null or f.expense_id is null
            or (e.user_id,e.category_id,e.expense_date,e.signals) is distinct from (f.user_id,f.category_id,f.expense_date,f.signals)))
      or exists(select 1 from repair_expected_stats e full join public.category_suggestion_signal_stats s
          using(user_id,category_id,signal_kind,signal_key)
        where coalesce(e.user_id,s.user_id)=m.user_id
          and (e.user_id is null or s.user_id is null or e.observation_count<>s.observation_count))
    );
  select count(*) into repaired from repair_candidates;
  perform m.user_id from public.category_suggestion_model_state m join repair_candidates c using(user_id)
    order by m.user_id for update of m;

  -- Aggregate fingerprints stay in this transaction; no notes, emails or UUIDs are logged.
  create temp table repair_source_before on commit drop as
    select name, md5(coalesce(string_agg(row_value::text,E'\n' order by row_value::text),'')) as fingerprint,
      count(row_value) as row_count from (
      select 'profiles' as name,to_jsonb(t) as row_value from public.profiles t union all
      select 'categories',to_jsonb(t) from public.categories t union all
      select 'expenses',to_jsonb(t) from public.expenses t union all
      select 'aliases',to_jsonb(t) from public.category_suggestion_aliases t union all
      select 'discards',to_jsonb(t) from public.offline_expense_discards t union all
      select 'proposals',to_jsonb(t) from public.category_suggestion_proposals t union all
      select 'outcomes',to_jsonb(t) from public.category_suggestion_outcomes t
    ) original group by name;
  select jsonb_agg(to_jsonb(t) order by name) into source_before from repair_source_before t;
  create temp table repair_model_before on commit drop as select m.* from public.category_suggestion_model_state m;
  create temp table repair_feedback_before on commit drop as select * from public.category_suggestion_feedback;
  create temp table repair_stats_before on commit drop as select * from public.category_suggestion_signal_stats;

  delete from public.category_suggestion_feedback f where f.user_id in(select user_id from repair_candidates)
    or f.expense_id in(select expense_id from repair_expected_feedback where user_id in(select user_id from repair_candidates));
  delete from public.category_suggestion_signal_stats where user_id in(select user_id from repair_candidates);
  insert into public.category_suggestion_feedback(expense_id,user_id,category_id,expense_date,signals,updated_at)
    select e.*,fixed_at from repair_expected_feedback e join repair_candidates c using(user_id);
  insert into public.category_suggestion_signal_stats(user_id,category_id,signal_kind,signal_key,observation_count,weighted_count,as_of,last_expense_date,updated_at)
    select e.user_id,e.category_id,e.signal_kind,e.signal_key,e.observation_count,e.weighted_count,fixed_at,e.last_expense_date,fixed_at
    from repair_expected_stats e join repair_candidates c using(user_id);
  update public.category_suggestion_model_state m
    set updated_at=greatest(fixed_at,m.updated_at+interval '1 microsecond')
    where m.user_id in(select user_id from repair_candidates);

  if exists(select 1 from repair_expected_feedback e full join public.category_suggestion_feedback f using(expense_id)
    where (e.user_id in(select user_id from repair_candidates) or f.user_id in(select user_id from repair_candidates))
      and (e.expense_id is null or f.expense_id is null
        or (e.user_id,e.category_id,e.expense_date,e.signals) is distinct from (f.user_id,f.category_id,f.expense_date,f.signals)
        or f.updated_at<>fixed_at)) then
    raise exception 'REPAIR_FEEDBACK_RECONCILIATION_FAILED';
  end if;
  if exists(select 1 from repair_expected_stats e full join public.category_suggestion_signal_stats s
      using(user_id,category_id,signal_kind,signal_key)
    where coalesce(e.user_id,s.user_id) in(select user_id from repair_candidates)
      and (e.user_id is null or s.user_id is null or e.observation_count<>s.observation_count
        or s.weighted_count<0 or abs(e.weighted_count-s.weighted_count)>0.00000001
        or s.as_of<>fixed_at or s.updated_at<>fixed_at or s.last_expense_date<>e.last_expense_date)) then
    raise exception 'REPAIR_STATS_RECONCILIATION_FAILED';
  end if;
  if exists(select 1 from repair_model_before b join public.category_suggestion_model_state m using(user_id)
    where (m.status,m.model_version,m.initialized_at) is distinct from (b.status,b.model_version,b.initialized_at)
      or (m.user_id in(select user_id from repair_candidates) and m.updated_at<=b.updated_at)
      or (m.user_id not in(select user_id from repair_candidates) and m.updated_at<>b.updated_at)) then
    raise exception 'REPAIR_MODEL_RECONCILIATION_FAILED';
  end if;
  if exists((select * from repair_stats_before where user_id not in(select user_id from repair_candidates)
      except select * from public.category_suggestion_signal_stats where user_id not in(select user_id from repair_candidates))
    union all (select * from public.category_suggestion_signal_stats where user_id not in(select user_id from repair_candidates)
      except select * from repair_stats_before where user_id not in(select user_id from repair_candidates))) then
    raise exception 'REPAIR_UNRELATED_STATS_CHANGED';
  end if;
  if exists((select * from repair_feedback_before f
      where f.user_id not in(select user_id from repair_candidates)
        and f.expense_id not in(select expense_id from repair_expected_feedback where user_id in(select user_id from repair_candidates))
      except select * from public.category_suggestion_feedback f
        where f.user_id not in(select user_id from repair_candidates)
          and f.expense_id not in(select expense_id from repair_expected_feedback where user_id in(select user_id from repair_candidates)))
    union all (select * from public.category_suggestion_feedback f
      where f.user_id not in(select user_id from repair_candidates)
        and f.expense_id not in(select expense_id from repair_expected_feedback where user_id in(select user_id from repair_candidates))
      except select * from repair_feedback_before f
        where f.user_id not in(select user_id from repair_candidates)
          and f.expense_id not in(select expense_id from repair_expected_feedback where user_id in(select user_id from repair_candidates)))) then
    raise exception 'REPAIR_UNRELATED_FEEDBACK_CHANGED';
  end if;
  select jsonb_agg(to_jsonb(t) order by name) into source_after from (
    select name,md5(coalesce(string_agg(row_value::text,E'\n' order by row_value::text),'')) as fingerprint,
      count(row_value) as row_count from (
      select 'profiles' as name,to_jsonb(t) as row_value from public.profiles t union all
      select 'categories',to_jsonb(t) from public.categories t union all
      select 'expenses',to_jsonb(t) from public.expenses t union all
      select 'aliases',to_jsonb(t) from public.category_suggestion_aliases t union all
      select 'discards',to_jsonb(t) from public.offline_expense_discards t union all
      select 'proposals',to_jsonb(t) from public.category_suggestion_proposals t union all
      select 'outcomes',to_jsonb(t) from public.category_suggestion_outcomes t
    ) original group by name
  ) t;
  if source_before is distinct from source_after then raise exception 'REPAIR_SOURCE_CHANGED'; end if;
  if clock_timestamp()-started>interval '60 seconds' then raise exception 'REPAIR_TOTAL_TIMEOUT'; end if;
  raise notice 'Suggestion repair: % candidate account(s); source fingerprints unchanged.',repaired;
end;
$repair$;
commit;
