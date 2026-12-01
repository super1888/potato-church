-- The operator appoints human administrators outside the application.
create table public.ai_budget_admins (
  account_id uuid primary key references auth.users(id),
  check (account_id <> '71d03000-0000-4000-9000-000000000001'::uuid)
);
create table public.ai_budget_config (
  singleton boolean primary key default true check (singleton),
  revision integer not null default 1 check (revision > 0),
  enabled boolean not null default false,
  model_id text not null default '' check (length(model_id) <= 256),
  account_daily_limit integer not null default 15 check (account_daily_limit >= 0),
  site_token_limit bigint not null default 0 check (site_token_limit >= 0),
  site_cost_limit_micros bigint not null default 0 check (site_cost_limit_micros >= 0),
  input_price_micros_per_million bigint not null default 0 check (input_price_micros_per_million >= 0),
  output_price_micros_per_million bigint not null default 0 check (output_price_micros_per_million >= 0),
  max_input_tokens integer not null default 0 check (max_input_tokens >= 0),
  max_output_tokens integer not null default 0 check (max_output_tokens >= 0)
);
insert into public.ai_budget_config(singleton) values(true);
alter table public.ai_budget_config enable row level security;
alter table public.ai_budget_admins enable row level security;
revoke all on public.ai_budget_config,public.ai_budget_admins from public;
do $$
declare browser_role text;
begin
  foreach browser_role in array array['anon','authenticated'] loop
    if exists(select 1 from pg_roles where rolname=browser_role) then
      execute format('revoke all on public.ai_budget_config,public.ai_budget_admins from %I',browser_role);
    end if;
  end loop;
end;
$$;

alter table public.operation_intents drop constraint operation_intents_operation_check,
  add constraint operation_intents_operation_check check (operation in
  ('publish','withdraw','rights','reply','version','reaction','settings','report','create_duo',
   'publish_duo','set_grant','withdraw_grants','editorial_request','editorial_resolve','ai_budget_update'));
