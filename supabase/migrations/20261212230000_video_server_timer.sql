-- Videos: "scheduled" became "posted" only when the GitHub "Autopilot" timer ran, and GitHub now runs it about twice a day
-- (8 Dec 2026: 6 hours late, 10 Dec: 12 hours late), so the app showed a public video as still scheduled and its covers
-- (YouTube thumbnails) were set late. The server's own clock now calls both, every 30 minutes, between the other jobs.
-- Both calls are safe to repeat: "tick" marks only videos whose time has passed and "thumbs" sets only covers not yet set.
-- Approved by the owner in the Approvals tab, 12 Dec 2026.
do $$ declare c text;
begin
  perform cron.unschedule(jobid) from cron.job where jobname in ('al-swati-video', 'al-swati-video-cover');
  select command into c from cron.job where jobname = 'al-swati-autopilot';
  if c is null then raise exception 'Run 0020_server_timer.sql first'; end if;
  perform cron.schedule('al-swati-video', '2,32 * * * *',
    replace(replace(c, '/functions/v1/ai', '/functions/v1/video'), '{"task":"autopilot"}', '{"action":"tick"}'));
  perform cron.schedule('al-swati-video-cover', '8,38 * * * *',
    replace(replace(c, '/functions/v1/ai', '/functions/v1/video-cover'), '{"task":"autopilot"}', '{"action":"thumbs"}'));
end $$;
