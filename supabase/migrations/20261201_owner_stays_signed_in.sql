-- The owner's choice (1 Dec 2026): the owner, Abu and supervisors stay signed in until they sign out themselves.
-- Other roles still sign in again after 7 days. (Applied to the project on 1 Dec 2026.)
create or replace function public.my_role()
 returns text
 language sql stable security definer set search_path to 'public'
as $function$
  select role from public.profiles
  where id = auth.uid() and active and not must_change
    and (role in ('admin', 'abu', 'supervisor')
         or (case when jsonb_typeof(auth.jwt() -> 'amr' -> 0 -> 'timestamp') = 'number'
              then (auth.jwt() -> 'amr' -> 0 ->> 'timestamp')::bigint > extract(epoch from now())::bigint - 7 * 86400
              else true end))
$function$;

create or replace function public.touch_sign_in()
 returns boolean
 language plpgsql security definer set search_path to 'public'
as $function$
declare r text;
begin
  select role into r from public.profiles where id = auth.uid() and active and not must_change;
  if r is null or r not in ('admin', 'abu', 'supervisor') then return false; end if;
  update auth.users set last_sign_in_at = now() where id = auth.uid() and (last_sign_in_at is null or last_sign_in_at < now() - interval '1 day');
  return true;
end $function$;
