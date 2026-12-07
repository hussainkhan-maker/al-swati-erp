-- The calculator's "Share this estimate" (and opening a shared estimate) are counted too, so we can see whether sharing brings people.
alter table public.web_events drop constraint if exists web_events_kind_check;
alter table public.web_events add constraint web_events_kind_check
  check (kind = any (array['lead','whatsapp','call','email','estimate','estimate_share','estimate_open']));
