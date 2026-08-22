-- Required once per hosted project before 03_schedule_retention_cron.sql.
-- The extension is project infrastructure, not application data.
create extension if not exists pg_cron with schema cron;

select extname, extversion
from pg_extension
where extname = 'pg_cron';
