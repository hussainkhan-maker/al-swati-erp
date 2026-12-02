-- Phone notifications (web push) for the owner's approvals. Applied 2 Dec 2026 (phone_push_notifications, phone_push_all_waiting_items).
create table if not exists public.push_subscriptions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  endpoint text not null unique,
  p256dh text not null,
  auth text not null,
  ua text,
  created_at timestamptz not null default now(),
  last_ok timestamptz,
  fails int not null default 0
);
alter table public.push_subscriptions enable row level security;
create policy "own push rows: read" on public.push_subscriptions for select using (user_id = auth.uid());
create policy "own push rows: add" on public.push_subscriptions for insert with check (user_id = auth.uid());
create policy "own push rows: change" on public.push_subscriptions for update using (user_id = auth.uid()) with check (user_id = auth.uid());
create policy "own push rows: remove" on public.push_subscriptions for delete using (user_id = auth.uid());
-- the server's own signing key (made by the push function on first use); no policies: only the server reads it
create table if not exists public.push_keys (
  id int primary key default 1 check (id = 1),
  public_key text not null,
  private_jwk jsonb not null,
  created_at timestamptz not null default now()
);
alter table public.push_keys enable row level security;
alter table public.agent_inbox add column if not exists notified_at timestamptz;
-- everything that waits in "Waiting for your yes" (not Claude requests) is announced once
create or replace function public.notify_owner_push() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.kind <> 'request' and new.status = 'waiting' and new.notified_at is null then
    perform net.http_post(
      url := 'https://keweaoogdnxietvyerhj.supabase.co/functions/v1/push',
      headers := jsonb_build_object('content-type', 'application/json', 'Authorization', 'Bearer <anon key, as in the cron jobs>'),
      body := jsonb_build_object('action', 'inbox', 'id', new.id)
    );
  end if;
  return new;
end $$;
drop trigger if exists agent_inbox_push on public.agent_inbox;
create trigger agent_inbox_push after insert or update of status on public.agent_inbox
  for each row execute function public.notify_owner_push();
