-- Fixer, 17 Dec 2026: the QA auditor releases a checked video by setting status 'qa_pass' (video function "tick" then
-- uploads it like the owner's Approve), but the check constraint did not allow 'qa_pass', so no QA-passed video could reach YouTube.
alter table public.video_ideas drop constraint if exists video_ideas_status_check;
alter table public.video_ideas add constraint video_ideas_status_check check (status = any (array[
  'idea', 'generating', 'rendering', 'review', 'qa_pass', 'approved', 'scheduled', 'made', 'posted', 'skipped', 'failed']));

-- The owner's approval card closes as "Approved by QA" (not "Sent back for a new version") when QA passes the video.
create or replace function public.video_to_approvals() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.status = 'review' and (tg_op = 'INSERT' or old.status is distinct from 'review') then
    if not exists (select 1 from agent_inbox where data->>'type' = 'video_review' and data->>'video_id' = new.id::text and status = 'waiting') then
      insert into agent_inbox (source, kind, area, status, title, body, data)
      values ('video', 'approval', 'website', 'waiting',
        'Nayi video: ' || coalesce(nullif(new.title_ar, ''), nullif(new.title_en, ''), 'video'),
        concat_ws(E'\n\n',
          'YouTube title: ' || coalesce(new.youtube_title, new.title_en, ''),
          'Approve karne pe YouTube pe agle slot pe public hogi (Itwar, Mangal, Jumeraat ya Hafta, shaam 7 baje). TikTok aur Instagram ki post agle social batch mein aayegi.',
          'Pehle "Video dekhein" dabakar dekh lein: pathar, zawiye aur Arabic theek hain.'),
        jsonb_build_object('type', 'video_review', 'video_id', new.id::text, 'benefit', 'Ek nayi maloomati video: YouTube, TikTok aur Instagram ke liye'));
    end if;
  elsif tg_op = 'UPDATE' and old.status = 'review' and new.status is distinct from 'review' then
    -- decided in Growth, Videos (or here, or by the QA auditor): the card closes by itself
    update agent_inbox set status = case when new.status = 'skipped' then 'rejected' else 'done' end,
      decided_at = coalesce(decided_at, now()),
      result = coalesce(result, case when new.status = 'qa_pass' then 'Approved by QA.' when new.status in ('approved', 'scheduled', 'posted') then 'Approved.' when new.status = 'skipped' then 'Not posted.' else 'Sent back for a new version.' end)
    where data->>'type' = 'video_review' and data->>'video_id' = new.id::text and status = 'waiting';
  end if;
  return new;
end $$;
revoke execute on function public.video_to_approvals() from public, anon, authenticated;
