-- S1 work/rights receipts remain valid. S2 receipts carry identifiers, never quoted text.
alter table public.operation_intents
  add column result_ref jsonb,
  drop constraint operation_intents_operation_check,
  add constraint operation_intents_operation_check check (operation in
    ('publish','withdraw','rights','reply','version','reaction','settings','report',
     'create_duo','publish_duo','set_grant','withdraw_grants','editorial_request','editorial_resolve')),
  drop constraint operation_intents_effect_check,
  add constraint operation_intents_effect_check check (
    (state='pending' and http_status is null and result_work_id is null and result_ref is null and error_code is null)
    or (state='succeeded' and http_status in (200,201) and error_code is null and
      case when operation='rights' then rights_kind is not null and rights_received_at is not null and result_ref is null
           when operation in ('publish','withdraw') then result_work_id is not null and result_ref is null
           else result_work_id is null and result_ref is not null and jsonb_typeof(result_ref)='object'
                and result_ref ? 'id' and jsonb_typeof(result_ref->'id')='string' end)
    or (state='failed' and http_status between 400 and 499 and error_code is not null and result_ref is null and result_work_id is null)
  );
