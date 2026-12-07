-- Ranking doctor (7 Dec 2026): what the SEO agents need to find, fix and learn.

-- 1. A blog post that is merged into another one keeps its address as a redirect to the page that absorbed it.
alter table public.blog_posts add column if not exists redirect_to text;
alter table public.blog_posts drop constraint if exists blog_posts_redirect_to_path;
alter table public.blog_posts add constraint blog_posts_redirect_to_path
  check (redirect_to is null or redirect_to ~ '^/[a-z0-9/_-]*/$');

-- The website build reads these with the public key (only addresses, never text).
create or replace function public.blog_redirects()
returns table (lang text, slug text, target_path text, redirect_to text)
language sql stable security definer set search_path = public as $$
  select lang, slug, target_path, redirect_to from public.blog_posts
  where status <> 'Published' and redirect_to is not null and slug is not null
$$;
revoke all on function public.blog_redirects() from public;
grant execute on function public.blog_redirects() to anon, authenticated;

-- 2. updated_at follows real content changes, so the sitemap date tells Google the truth.
create or replace function public.blog_posts_touch()
returns trigger language plpgsql set search_path = public as $$
begin
  if new.updated_at is not distinct from old.updated_at and (
       new.body is distinct from old.body or new.title is distinct from old.title
    or new.meta_description is distinct from old.meta_description or new.keywords is distinct from old.keywords
    or new.area is distinct from old.area or new.image_url is distinct from old.image_url
    or new.status is distinct from old.status) then
    new.updated_at := now();
  end if;
  return new;
end $$;
drop trigger if exists blog_posts_touch on public.blog_posts;
create trigger blog_posts_touch before update on public.blog_posts
  for each row execute function public.blog_posts_touch();

-- 3. Every ranking fix an agent makes, with the numbers before and after, so the agents learn what works.
create table if not exists public.seo_actions (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  agent text not null,               -- 'ranking_doctor', 'search_gaps', 'site_fix', 'blog', ...
  kind text not null,                -- 'recrawl', 'canonical', 'cannibal', 'snippet', 'gap', 'title', 'merge', 'citation', 'maps', ...
  url text,
  queries text[],
  change text not null,              -- what was changed, in one or two lines
  before jsonb,                      -- {impressions, clicks, ctr, position, crawled_at, state, ...} at the time of the change
  check_after date,                  -- when to measure (normally +14 days, then +28)
  after jsonb,
  verdict text check (verdict in ('worked', 'no_change', 'worse', 'too_early', 'undone')),
  lesson text
);
create index if not exists seo_actions_check_idx on public.seo_actions (check_after) where verdict is null or verdict = 'too_early';
alter table public.seo_actions enable row level security;
drop policy if exists seo_actions_read on public.seo_actions;
create policy seo_actions_read on public.seo_actions for select using (my_role() = 'admin');

-- 4. Pages Google should read again; the browser helper asks Search Console for them (Google allows about 10 a day).
create table if not exists public.recrawl_queue (
  url text primary key,
  reason text,
  priority int not null default 5,   -- 1 = money page, 9 = low
  added_at timestamptz not null default now(),
  requested_at timestamptz,
  result text
);
alter table public.recrawl_queue enable row level security;
drop policy if exists recrawl_queue_read on public.recrawl_queue;
create policy recrawl_queue_read on public.recrawl_queue for select using (my_role() = 'admin');
