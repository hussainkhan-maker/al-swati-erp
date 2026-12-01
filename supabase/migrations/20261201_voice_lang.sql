-- The language the app listens and talks in, apart from the screen language. Abu reads Arabic screens and papers,
-- but the assistant talks with him in Urdu (owner's choice, 1 Dec 2026). (Applied to the project on 1 Dec 2026.)
alter table public.profiles add column if not exists voice_lang text check (voice_lang in ('ur','ar','en'));
update public.profiles set voice_lang = 'ur' where role = 'abu';
