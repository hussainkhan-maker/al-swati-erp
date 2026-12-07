-- The main agent and its growth and learning jobs ("brain") ran only from the GitHub "Autopilot" timer, which GitHub
-- often runs late or skips (on 7 Dec 2026 nothing ran from 01:04 to 10:26 UTC). The server's own clock now calls it too,
-- at :15 and :45, between the GitHub runs. Each call does at most one job that is due, so a second caller is harmless.
-- Owner's go-ahead: 7 Dec 2026.
do $$ declare c text;
begin
  perform cron.unschedule(jobid) from cron.job where jobname = 'al-swati-brain';
  select command into c from cron.job where jobname = 'al-swati-autopilot';
  if c is null then raise exception 'Run 0020_server_timer.sql first'; end if;
  perform cron.schedule('al-swati-brain', '15,45 * * * *',
    replace(replace(c, '/functions/v1/ai', '/functions/v1/brain'), '{"task":"autopilot"}', '{"action":"tick"}'));
end $$;
