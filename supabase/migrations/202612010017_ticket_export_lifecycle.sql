-- 0016 recorded the last claim's expiry, but neither the quota day nor render time.
alter table public.operation_intents add column export_quota_day date;
update public.operation_intents
  set export_quota_day=((lease_until-interval '10 seconds') at time zone 'UTC')::date
  where operation='export';
alter table public.operation_intents add constraint operation_intents_export_quota_day_check
  check ((operation='export')=(export_quota_day is not null));
create index intents_export_quota_day on public.operation_intents(account_id,export_quota_day)
  where operation='export';

alter table public.ticket_exports add column pixels_expires_at timestamptz;
update public.ticket_exports x set pixels_expires_at=i.lease_until+interval '168 hours'
  from public.operation_intents i where i.id=x.id;
alter table public.ticket_exports alter column pixels_expires_at set not null,
  drop constraint ticket_exports_id_fkey,
  add constraint ticket_exports_id_fkey foreign key(id) references public.operation_intents(id) on delete cascade,
  drop constraint ticket_exports_account_id_fkey,
  add constraint ticket_exports_account_id_fkey foreign key(account_id) references public.accounts(id) on delete cascade,
  drop constraint ticket_exports_use_object_id_fkey,
  add constraint ticket_exports_use_object_id_fkey foreign key(use_object_id) references public.use_objects(id) on delete cascade;
create index ticket_exports_pixels_expiry on public.ticket_exports(pixels_expires_at);

-- A purged page keeps its version IDs and range. The existing byte-length check
-- still forbids empty byte strings for pages with pixels.
alter table public.ticket_export_pages alter column png drop not null,
  drop constraint ticket_export_pages_export_id_fkey,
  add constraint ticket_export_pages_export_id_fkey foreign key(export_id) references public.ticket_exports(id) on delete cascade;
update public.ticket_export_pages p set png=null
  from public.ticket_exports x where p.export_id=x.id and x.pixels_expires_at<=statement_timestamp();
