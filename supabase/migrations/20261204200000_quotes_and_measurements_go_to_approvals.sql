-- Money approvals decided on their own screen (a quotation's Approve & Lock, a site measurement) also get a card in Approvals,
-- so the owner's phone rings and one tap opens the right quotation or measurement. The card closes by itself.
-- Abu's projects come too (marked "Abu ka project"): the owner sees them; Abu still approves his own as before.

create function public.quote_ready(q public.quotes) returns boolean language sql immutable as $$
  select q.status = 'Draft'
     and coalesce(q.rfq -> 'lock', 'null'::jsonb) in ('null'::jsonb, 'false'::jsonb)
     and jsonb_typeof(coalesce(q.lines, '[]'::jsonb)) = 'array' and jsonb_array_length(coalesce(q.lines, '[]'::jsonb)) > 0
     and not exists (select 1 from jsonb_array_elements(q.lines) l
                     where case when (l ->> 'rate') ~ '^\s*[0-9]+(\.[0-9]+)?\s*$' then (l ->> 'rate')::numeric else 0 end <= 0)
$$;

create function public.quote_to_approvals() returns trigger
language plpgsql security definer set search_path = public as $$
declare q public.quotes;
begin
  if tg_op = 'DELETE' then q := old; else q := new; end if;
  if tg_op <> 'DELETE' and public.quote_ready(q) then
    if not exists (select 1 from agent_inbox where data->>'type' = 'open_quote' and data->>'quote_id' = q.id::text and status = 'waiting') then
      insert into agent_inbox (source, kind, area, status, title, body, data)
      values ('quote', 'approval', 'money', 'waiting',
        'Quotation tayyar: ' || coalesce(nullif(q.title, ''), nullif(q.client, ''), 'quotation') || case when q.owner = 'abu' then ' (Abu ka project)' else '' end,
        concat_ws(E'\n\n',
          case when coalesce(q.client, '') <> '' then 'Client: ' || q.client end,
          'Har line ki qeemat lag chuki hai. Kholein, qeemat aur margin dekhein, payment ki shartein likhein aur "Approve & Lock" dabayein.'),
        jsonb_build_object('type', 'open_quote', 'quote_id', q.id::text, 'benefit', 'Quotation jaldi client tak jayegi'));
    end if;
  else
    update agent_inbox set status = 'done', decided_at = coalesce(decided_at, now()),
      result = coalesce(result, case when tg_op = 'DELETE' then 'Quotation deleted.' else 'Quotation: ' || coalesce(q.status, '') end)
    where data->>'type' = 'open_quote' and data->>'quote_id' = q.id::text and status = 'waiting';
  end if;
  return null;
end $$;

create function public.measure_to_approvals() returns trigger
language plpgsql security definer set search_path = public as $$
declare s public.site_sheets; pname text; powner text;
begin
  if tg_op = 'DELETE' then s := old; else s := new; end if;
  select p.name, p.owner into pname, powner from projects p where p.id = s.project_id;
  if tg_op <> 'DELETE' and s.kind = 'measure' and s.status = 'final' then
    if not exists (select 1 from agent_inbox where data->>'type' = 'open_measure' and data->>'sheet_id' = s.id::text and status = 'waiting') then
      insert into agent_inbox (source, kind, area, status, title, body, data)
      values ('site', 'approval', 'money', 'waiting',
        'Paimaish manzoori ke liye: ' || coalesce(pname, 'project') || coalesce(' · ' || nullif(s.party, ''), '') || case when powner = 'abu' then ' (Abu ka project)' else '' end,
        concat_ws(E'\n\n',
          'Site se ' || coalesce(trim(to_char(s.total, 'FM999G999D00')), '?') || ' m² ki paimaish aayi hai' || coalesce(' (' || nullif(s.party, '') || ')', '') || '.',
          case when powner = 'abu' then 'Yeh Abu ka project hai: Abu bhi ise manzoor kar sakte hain. Jo pehle manzoor kare, card band ho jayega.' end,
          'Kholein, lambai chaurai dekhein, aur theek ho to manzoor karein: tab yeh m² thekedar ke hisaab mein judenge.'),
        jsonb_build_object('type', 'open_measure', 'sheet_id', s.id::text, 'benefit', 'Thekedar ka hisaab sahi rahega'));
    end if;
  else
    update agent_inbox set status = 'done', decided_at = coalesce(decided_at, now()),
      result = coalesce(result, case when tg_op = 'DELETE' or s.status = 'cancelled' then 'Paimaish cancel hui.' when s.status = 'paid' then 'Manzoor: m² hisaab mein jud gaye.' else 'Paimaish wapas khuli.' end)
    where data->>'type' = 'open_measure' and data->>'sheet_id' = s.id::text and status = 'waiting';
  end if;
  return null;
end $$;

revoke execute on function public.quote_to_approvals() from public, anon, authenticated;
revoke execute on function public.measure_to_approvals() from public, anon, authenticated;
create trigger quotes_to_approvals after insert or update or delete on public.quotes for each row execute function public.quote_to_approvals();
create trigger site_sheets_to_approvals after insert or update of status, kind, total or delete on public.site_sheets for each row execute function public.measure_to_approvals();
