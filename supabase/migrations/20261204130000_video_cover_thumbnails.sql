alter table public.video_ideas
  add column if not exists thumb_at timestamptz,
  add column if not exists thumb_tries integer not null default 0,
  add column if not exists thumb_error text;
comment on column public.video_ideas.thumb_at is 'When the cover picture (videos/<id>.jpg) was set as the YouTube thumbnail';
-- videos already on YouTube before covers existed: their covers are set by hand, so the function does not try them
update public.video_ideas set thumb_tries = 3, thumb_error = 'made before covers' where youtube_id is not null and thumb_at is null;

-- retry once a day while YouTube refuses (for example before the channel is verified by phone)
alter table public.video_ideas add column if not exists thumb_next timestamptz;
comment on column public.video_ideas.thumb_next is 'When to try the YouTube thumbnail again (once a day while YouTube refuses, e.g. before the channel is verified)';
-- the four Shorts whose covers were made by hand (website images/video-covers/<id>.jpg): try them too
update public.video_ideas set thumb_tries = 0, thumb_error = null, thumb_next = null
 where id in ('d0ec0326-b943-4c0b-a3d0-0fd04d432229','ca30b21b-28c7-4093-ac37-56fc4335ede8','9e3ddb67-f592-4d04-93fb-a507ac68f0e6','36924e41-a31d-4758-85a4-f2e502322667');
