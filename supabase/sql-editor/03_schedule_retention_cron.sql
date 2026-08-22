-- Run only after 04_postflight_existing_schema.sql succeeds.
-- Creates exactly one daily V3 retention job at 02:15 UTC.

begin;

do $$
declare
  v_job_id bigint;
begin
  if to_regclass('cron.job') is null then
    raise exception 'PG_CRON_NOT_AVAILABLE';
  end if;

  for v_job_id in
    select jobid
    from cron.job
    where jobname = 'category-suggestions-v3-retention'
  loop
    perform cron.unschedule(v_job_id);
  end loop;

  perform cron.schedule(
    'category-suggestions-v3-retention',
    '15 2 * * *',
    $command$select public.purge_expired_category_suggestion_state_v3();$command$
  );
end;
$$;

select jobid, jobname, schedule, command
from cron.job
where jobname = 'category-suggestions-v3-retention';

commit;
