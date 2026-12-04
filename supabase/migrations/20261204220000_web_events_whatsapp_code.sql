-- A WhatsApp tap on the website carries the reference code that ends the client's first message,
-- so the owner can see which page a WhatsApp chat came from.
alter table public.web_events add column if not exists code text;
create index if not exists web_events_code_idx on public.web_events (code) where code is not null;
