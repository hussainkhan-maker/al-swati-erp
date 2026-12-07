-- Security fixes for the six findings of the app check of 5 December 2026, done on the owner's go-ahead (7 Dec 2026).
-- Abu sees only what belongs to his own projects (owner = 'abu'); the supervisor never sees rates or SAR amounts; the
-- company profile is no longer readable without signing in.

-- Safe checks used below (they never fail on a text that is not an id).
create or replace function public.abu_folder(t text) returns boolean language sql stable security definer set search_path = public as $$
  select case when t ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then public.abu_project(t::uuid) else false end
$$;
create or replace function public.abu_txn(t uuid) returns boolean language sql stable security definer set search_path = public as $$
  select exists(select 1 from public.txns where id = t and public.abu_project(project_id))
$$;
create or replace function public.abu_quote(q uuid) returns boolean language sql stable security definer set search_path = public as $$
  select exists(select 1 from public.quotes where id = q and owner = 'abu')
$$;
create or replace function public.abu_subcontractor(ps uuid[]) returns boolean language sql stable security definer set search_path = public as $$
  select exists(select 1 from unnest(coalesce(ps, '{}'::uuid[])) p where public.abu_project(p))
$$;
create or replace function public.abu_receipt(path text) returns boolean language sql stable security definer set search_path = public as $$
  select exists(select 1 from public.txns where receipt_path = path and public.abu_project(project_id))
$$;

-- 1. Company profile (with the price table): signed-in staff only. The website does not read it and the server
--    functions use their own key, so nothing outside the app loses anything.
drop policy if exists prefs_public on public.preferences;
drop policy if exists prefs_company_profile on public.preferences;
create policy prefs_company_profile on public.preferences for select to authenticated
  using (key = 'company_profile' and public.my_role() is not null);

-- 6. Settings: the owner reads every row. Abu reads only what his screens need; the margin, every project's rate and
--    retention, contacts, backups and the agents' state stay with the owner. His own projects' terms come from
--    my_project_terms().
drop policy if exists prefs_read on public.preferences;
create policy prefs_read on public.preferences for select using (public.my_role() = 'admin');
drop policy if exists prefs_read_abu on public.preferences;
create policy prefs_read_abu on public.preferences for select
  using (public.my_role() = 'abu' and key in ('companies', 'company_profile', 'quote_terms', 'teach_words', 'site_terms'));

create or replace function public.my_project_terms() returns jsonb language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_object_agg(e.key, e.value), '{}'::jsonb)
  from public.preferences p, jsonb_each(case when jsonb_typeof(p.value) = 'object' then p.value else '{}'::jsonb end) e
  where p.key = 'project_terms'
    and (public.my_role() = 'admin' or (public.my_role() = 'abu' and public.abu_folder(e.key)))
$$;

-- 5. Abu: prices he saved himself or that belong to his projects' bills and quotations; subcontractors working on his
--    projects; price requests he sent or for his quotations; receipts and documents of his projects.
drop policy if exists prices_read on public.prices;
create policy prices_read on public.prices for select using (
  public.my_role() = 'admin'
  or (public.my_role() = 'abu' and (created_by = auth.uid() or public.abu_txn(txn_id) or public.abu_quote(quote_id))));

drop policy if exists subs_read on public.subcontractors;
create policy subs_read on public.subcontractors for select using (
  public.my_role() = 'admin' or (public.my_role() = 'abu' and public.abu_subcontractor(projects)));
drop policy if exists subs_update on public.subcontractors;
create policy subs_update on public.subcontractors for update using (
  public.my_role() = 'admin' or (public.my_role() = 'abu' and public.abu_subcontractor(projects)));

drop policy if exists sreq_read on public.supplier_requests;
create policy sreq_read on public.supplier_requests for select using (
  public.my_role() = 'admin' or (public.my_role() = 'abu' and (created_by = auth.uid() or public.abu_quote(quote_id))));
drop policy if exists sreq_update on public.supplier_requests;
create policy sreq_update on public.supplier_requests for update using (
  public.my_role() = 'admin' or (public.my_role() = 'abu' and (created_by = auth.uid() or public.abu_quote(quote_id))));

drop policy if exists receipts_read on storage.objects;
create policy receipts_read on storage.objects for select to authenticated using (
  bucket_id = 'receipts' and (
    public.my_role() = 'admin'
    or (storage.foldername(name))[1] = auth.uid()::text
    or (public.my_role() = 'abu' and public.abu_receipt(name))));

drop policy if exists documents_read on storage.objects;
create policy documents_read on storage.objects for select to authenticated using (
  bucket_id = 'documents' and (
    public.my_role() in ('admin', 'engineer')
    or (public.my_role() = 'abu' and public.abu_folder((storage.foldername(name))[1]))
    or (public.my_role() = 'supervisor' and public.is_member(((storage.foldername(name))[1])::uuid))));

-- 3. Quotations: Abu no longer reads the rows (they hold the costs, the margin of the lock and a history with the
--    margin). abu_quotes() gives him his own quotations with quantities, units and selling rates, the AI check's notes
--    and a history without money words; abu_quote_back() is his "approve and send back".
drop policy if exists quotes_read on public.quotes;
create policy quotes_read on public.quotes for select using (public.my_role() = 'admin');
drop policy if exists quotes_update on public.quotes;
create policy quotes_update on public.quotes for update using (public.my_role() = 'admin');

create or replace function public.abu_quotes() returns setof jsonb language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'id', q.id, 'title', q.title, 'client', q.client, 'owner', q.owner, 'status', q.status, 'lost_reason', q.lost_reason,
    'project_id', q.project_id, 'created_at', q.created_at, 'updated_at', q.updated_at,
    'lines', coalesce((select jsonb_agg(jsonb_build_object('desc', l->'desc', 'qty', l->'qty', 'unit', l->'unit', 'rate', l->'rate') order by n)
                       from jsonb_array_elements(case when jsonb_typeof(q.lines) = 'array' then q.lines else '[]'::jsonb end) with ordinality as x(l, n)), '[]'::jsonb),
    'history', coalesce((select jsonb_agg(h order by n) from jsonb_array_elements_text(case when jsonb_typeof(q.history) = 'array' then q.history else '[]'::jsonb end) with ordinality as y(h, n)
                         where h !~* '(margin|cost|profit|SAR|ريال)'), '[]'::jsonb),
    'rfq', jsonb_build_object(
      'lock', case when q.rfq->'lock' is not null and q.rfq->'lock' <> 'null'::jsonb then 'true'::jsonb else 'null'::jsonb end,
      'audit', case when q.rfq->'audit' is null or q.rfq->'audit' = 'null'::jsonb then null else jsonb_build_object(
        'summary', q.rfq->'audit'->'summary', 'missing', q.rfq->'audit'->'missing', 'rfis', q.rfq->'audit'->'rfis', 'stale', q.rfq->'audit'->'stale',
        'lines', (select jsonb_agg(jsonb_build_object('i', a->'i', 'level', a->'level', 'issue', a->'issue', 'suggest_qty', a->'suggest_qty'))
                  from jsonb_array_elements(case when jsonb_typeof(q.rfq->'audit'->'lines') = 'array' then q.rfq->'audit'->'lines' else '[]'::jsonb end) a)) end))
  from public.quotes q
  where public.my_role() = 'abu' and q.owner = 'abu'
  order by q.updated_at desc
$$;

create or replace function public.abu_quote_back(qid uuid) returns void language plpgsql security definer set search_path = public as $$
begin
  if public.my_role() is distinct from 'abu' then raise exception 'Only Abu'; end if;
  update public.quotes
     set status = 'Draft', updated_at = now(),
         history = coalesce(case when jsonb_typeof(history) = 'array' then history end, '[]'::jsonb)
                   || to_jsonb(to_char(now() at time zone 'Asia/Riyadh', 'YYYY-MM-DD HH24:MI') || ' status → Draft (abu)')
   where id = qid and owner = 'abu' and status = 'Abu Review';
  if not found then raise exception 'This quotation is not waiting for Abu'; end if;
end $$;

-- 4. Orders page: the supervisor writes metres and pieces only. The supplier's rate, the SAR amount and the bill are
--    written by the owner or Abu. The supervisor reads his own sheets through sup_sheets() (no rate, amount or bill);
--    once a sheet has a rate he can no longer read or change the row itself, and he can never save a rate.
drop policy if exists sheets_read on public.site_sheets;
create policy sheets_read on public.site_sheets for select using (
  public.my_role() = 'admin'
  or (public.my_role() = 'abu' and public.abu_project(project_id))
  or (public.my_role() = 'supervisor' and created_by = auth.uid() and rate is null and amount is null and txn_id is null));
drop policy if exists sheets_update on public.site_sheets;
create policy sheets_update on public.site_sheets for update
  using (public.my_role() = 'admin'
         or (public.my_role() = 'abu' and public.abu_project(project_id))
         or (public.my_role() = 'supervisor' and created_by = auth.uid() and rate is null and amount is null and txn_id is null))
  with check (public.my_role() = 'admin'
         or (public.my_role() = 'abu' and public.abu_project(project_id))
         or (public.my_role() = 'supervisor' and created_by = auth.uid() and rate is null and amount is null and txn_id is null and kind <> 'pay'));
drop policy if exists sheets_insert on public.site_sheets;
create policy sheets_insert on public.site_sheets for insert with check (
  public.my_role() = 'admin'
  or (public.my_role() = 'abu' and public.abu_project(project_id))
  or (public.my_role() = 'supervisor' and public.is_member(project_id) and rate is null and amount is null and txn_id is null and kind <> 'pay'));

create or replace function public.sup_sheets() returns table (id uuid, created_at timestamptz, updated_at timestamptz, created_by uuid, project_id uuid,
  kind text, party text, lines jsonb, total numeric, status text, final_at timestamptz, heard text)
language sql stable security definer set search_path = public as $$
  select s.id, s.created_at, s.updated_at, s.created_by, s.project_id, s.kind, s.party, s.lines, s.total, s.status, s.final_at, s.heard
  from public.site_sheets s
  where public.my_role() = 'supervisor' and s.created_by = auth.uid() and s.kind <> 'pay'
  order by s.created_at desc limit 300
$$;

-- 2. A staff member's spoken new project waits for the owner's yes ("pending"); Approve makes it active.
alter table public.projects drop constraint if exists projects_status_check;
alter table public.projects add constraint projects_status_check check (status in ('active', 'pending', 'closed'));

-- The functions that hand out data or change a quotation: signed-in people only (each one checks the role itself).
-- The small yes/no checks above stay callable like the existing abu_project(), because the access rules use them.
revoke all on function public.my_project_terms(), public.abu_quotes(), public.abu_quote_back(uuid), public.sup_sheets() from public, anon;
grant execute on function public.my_project_terms(), public.abu_quotes(), public.abu_quote_back(uuid), public.sup_sheets() to authenticated;
