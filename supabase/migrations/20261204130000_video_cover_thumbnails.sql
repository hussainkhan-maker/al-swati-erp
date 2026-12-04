alter table public.video_ideas
  add column if not exists thumb_at timestamptz,
  add column if not exists thumb_tries integer not null default 0,
  add column if not exists thumb_error text;
comment on column public.video_ideas.thumb_at is 'When the cover picture (videos/<id>.jpg) was set as the YouTube thumbnail';
-- videos already on YouTube before covers existed: their covers are set by hand, so the function does not try them
update public.video_ideas set thumb_tries = 3, thumb_error = 'made before covers' where youtube_id is not null and thumb_at is null;
