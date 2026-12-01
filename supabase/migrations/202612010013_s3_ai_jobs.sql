-- The dispatched intent is terminal for lease takeover even when its provider outcome is unknown.
alter table public.operation_intents
  add column reset_at timestamptz,
  drop constraint operation_intents_operation_check,
  add constraint operation_intents_operation_check check (operation in
    ('publish','withdraw','rights','reply','version','reaction','settings','report',
     'create_duo','publish_duo','set_grant','withdraw_grants','editorial_request','editorial_resolve',
     'ai_budget_update','ai_request')),
  drop constraint operation_intents_state_check,
  add constraint operation_intents_state_check check (state in ('pending','dispatching','reconciling','succeeded','failed')),
  drop constraint operation_intents_effect_check,
  add constraint operation_intents_effect_check check (
    ((state='pending' or (state in ('dispatching','reconciling') and operation='ai_request'))
      and http_status is null and result_work_id is null and result_ref is null and error_code is null)
    or (state='succeeded' and http_status in (200,201) and error_code is null and
      case when operation='rights' then rights_kind is not null and rights_received_at is not null and result_ref is null
           when operation in ('publish','withdraw') then result_work_id is not null and result_ref is null
           else result_work_id is null and result_ref is not null and jsonb_typeof(result_ref)='object'
                and result_ref ? 'id' and jsonb_typeof(result_ref->'id')='string' end)
    or (state='failed' and (http_status between 400 and 499 or (http_status=503 and operation='ai_request'))
      and error_code is not null and result_ref is null and result_work_id is null)),
  add check (reset_at is null or (operation='ai_request' and state='failed' and http_status=429));

create table public.account_ai_day (
  account_id uuid not null references public.accounts(id),
  budget_day date not null,
  used integer not null default 0 check (used>=0),
  reserved integer not null default 0 check (reserved>=0),
  primary key(account_id,budget_day)
);
create table public.site_ai_day (
  budget_day date primary key,
  used_tokens bigint not null default 0 check (used_tokens>=0),
  reserved_tokens bigint not null default 0 check (reserved_tokens>=0),
  used_cost_micros bigint not null default 0 check (used_cost_micros>=0),
  reserved_cost_micros bigint not null default 0 check (reserved_cost_micros>=0)
);
create table public.ai_reservations (
  operation_id uuid primary key references public.operation_intents(id),
  account_id uuid not null,
  budget_day date not null references public.site_ai_day(budget_day),
  foreign key(account_id,budget_day) references public.account_ai_day(account_id,budget_day),
  state text not null check (state in ('reserved','dispatched','settled','released')),
  config_revision integer not null,
  model_id text not null,
  max_input_tokens integer not null check(max_input_tokens>0),
  max_output_tokens integer not null check(max_output_tokens>0),
  input_price bigint not null check(input_price>0),
  output_price bigint not null check(output_price>0),
  reserved_tokens bigint not null check(reserved_tokens=max_input_tokens::bigint+max_output_tokens),
  reserved_cost_micros bigint not null check(reserved_cost_micros>0),
  input_grants jsonb not null check (jsonb_typeof(input_grants)='array'),
  actual_input integer check(actual_input between 0 and max_input_tokens),
  actual_output integer check(actual_output between 0 and max_output_tokens),
  actual_cost_micros bigint check(actual_cost_micros between 0 and reserved_cost_micros),
  provider_ref text,
  check ((state='settled' and actual_input is not null and actual_output is not null and actual_cost_micros is not null)
    or (state<>'settled' and actual_input is null and actual_output is null and actual_cost_micros is null))
);
create index ai_reservations_reconciliation on public.ai_reservations(budget_day,operation_id) where state='dispatched';
alter table public.account_ai_day enable row level security;
alter table public.site_ai_day enable row level security;
alter table public.ai_reservations enable row level security;
revoke all on public.account_ai_day,public.site_ai_day,public.ai_reservations from public;
do $roles$
declare browser_role text;
begin
  foreach browser_role in array array['anon','authenticated'] loop
    if exists(select 1 from pg_roles where rolname=browser_role) then
      execute format('revoke all on public.account_ai_day,public.site_ai_day,public.ai_reservations from %I',browser_role);
    end if;
  end loop;
end $roles$;
