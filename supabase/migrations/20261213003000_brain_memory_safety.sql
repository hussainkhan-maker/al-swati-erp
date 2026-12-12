-- The agents' memory must never be lost (owner, 13 Dec 2026). Applied with the Supabase connector on 13 Dec 2026.
-- 1. brain_history: every earlier version of a preferences value (handbook, learning_state, brain_state, rank_board, ...), last 100 per key.
create table if not exists public.brain_history (
  id bigserial primary key,
  key text not null,
  value jsonb,
  op text not null,
  changed_at timestamptz not null default now()
);
create index if not exists brain_history_key_id on public.brain_history (key, id desc);
alter table public.brain_history enable row level security;

create or replace function public.keep_brain_history() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'UPDATE' and old.value is not distinct from new.value then return null; end if;
  if old.key = 'backups' then return null; end if;
  insert into public.brain_history (key, value, op) values (old.key, old.value, lower(tg_op));
  delete from public.brain_history h
   where h.key = old.key
     and h.id < (select min(id) from (select id from public.brain_history where key = old.key order by id desc limit 100) s);
  return null;
end $$;
drop trigger if exists preferences_history on public.preferences;
create trigger preferences_history after update or delete on public.preferences
  for each row execute function public.keep_brain_history();

-- 2. recycle_bin: a deleted row of a learning table is kept for 90 days.
create table if not exists public.recycle_bin (
  id bigserial primary key,
  tbl text not null,
  row_data jsonb not null,
  deleted_at timestamptz not null default now(),
  deleted_by text default current_user
);
create index if not exists recycle_bin_tbl on public.recycle_bin (tbl, deleted_at desc);
alter table public.recycle_bin enable row level security;

create or replace function public.to_recycle_bin() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  insert into public.recycle_bin (tbl, row_data) values (tg_table_name, to_jsonb(old));
  return null;
end $$;

do $$
declare t text;
begin
  foreach t in array array['agent_runs','agent_tasks','agent_inbox','qa_queue','learning_changes','seo_actions','seo_rows','seo_days',
                           'index_status','video_ideas','video_hashtags','website_projects','owner_actions','web_events','agent_reports']
  loop
    if to_regclass('public.' || t) is not null then
      execute format('drop trigger if exists %I on public.%I', t || '_recycle', t);
      execute format('create trigger %I after delete on public.%I for each row execute function public.to_recycle_bin()', t || '_recycle', t);
    end if;
  end loop;
end $$;

-- 3. agent_prompts: every version of each scheduled agent's instructions (the Watchdog saves them daily).
create table if not exists public.agent_prompts (
  id bigserial primary key,
  trigger_id text not null,
  name text not null,
  model text,
  cron text,
  prompt text not null,
  prompt_md5 text generated always as (md5(prompt)) stored,
  saved_at timestamptz not null default now()
);
create index if not exists agent_prompts_trigger on public.agent_prompts (trigger_id, saved_at desc);
alter table public.agent_prompts enable row level security;

-- 4. empty the recycle bin after 90 days (daily, 01:10 UTC).
select cron.unschedule(jobid) from cron.job where jobname = 'al-swati-recycle-prune';
select cron.schedule('al-swati-recycle-prune', '10 1 * * *', $c$delete from public.recycle_bin where deleted_at < now() - interval '90 days'$c$);
