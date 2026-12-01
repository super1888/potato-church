-- A lodged request is itself the receipt. Only the maintainer's server connection can read the inbox.
alter table public.operation_intents drop constraint operation_intents_operation_check,
  add constraint operation_intents_operation_check check (operation in ('publish','withdraw','rights')),
  add column rights_kind text check (rights_kind in ('access','withdraw','delete')),
  add column rights_received_at timestamptz,
  add column rights_closed_at timestamptz;
alter table public.operation_intents drop constraint operation_intents_check,
  add constraint operation_intents_effect_check check (
    (state='pending' and http_status is null and result_work_id is null and error_code is null)
    or (state='succeeded' and http_status in (200,201) and error_code is null
      and ((operation='rights' and rights_kind is not null and rights_received_at is not null)
        or (operation<>'rights' and result_work_id is not null)))
    or (state='failed' and http_status between 400 and 499 and error_code is not null)
  );
create index rights_inbox on public.operation_intents(rights_received_at)
  where operation='rights' and rights_closed_at is null;
