-- The learning loop: every website change the team makes (a new article, district or project page, a rewritten page,
-- a page change an agent proposed) is written down with the day it went live. After 14 and again after 28 days the
-- main agent's "results" job measures the page on Google (shown, clicks, position) and on the website (WhatsApp, call
-- and email taps), and records whether the change worked. The lessons job turns those results into rules every agent reads.
create table if not exists public.learning_changes (
  id text primary key,                        -- "post:<blog_posts.id>" or "inbox:<agent_inbox.id>"
  kind text not null,                         -- article | district | project | boost | rewrite | page_change
  title text not null,
  pages text[] not null default '{}',         -- site paths, e.g. /ar/blog/stone-installation-price-riyadh/
  keyword text,                               -- the Google search the change was aimed at, when known
  lang text,
  source text,                                -- who made it: autopilot, seo-agent, ranking, claude, manual…
  note text,                                  -- what was done (the team's own words), for the lessons job
  live_at timestamptz not null,
  check14 jsonb,                              -- { at, before, after, verdict, why }
  check28 jsonb,
  verdict text check (verdict in ('worked', 'no_effect', 'worse', 'unclear')),
  verdict_at timestamptz,
  created_at timestamptz not null default now()
);
create index if not exists learning_changes_live on public.learning_changes (live_at desc);

alter table public.learning_changes enable row level security;
drop policy if exists learning_changes_read on public.learning_changes;
create policy learning_changes_read on public.learning_changes for select using (public.my_role() = 'admin');
-- Writes come only from the server (service key in the "brain" function).
