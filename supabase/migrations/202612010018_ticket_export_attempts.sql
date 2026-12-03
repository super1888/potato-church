create table public.ticket_export_attempt_days (
  account_id uuid not null references public.accounts(id) on delete cascade,
  attempt_day date not null,
  attempts integer not null check (attempts>0),
  primary key(account_id,attempt_day)
);
alter table public.ticket_export_attempt_days enable row level security;
revoke all on public.ticket_export_attempt_days from public;
do $roles$
declare role_name text;
begin
  foreach role_name in array array['anon','authenticated'] loop
    if exists(select 1 from pg_roles where rolname=role_name) then
      execute format('revoke all on public.ticket_export_attempt_days from %I',role_name);
    end if;
  end loop;
end $roles$;

-- 0017 retained the most recent claim day per intent. Seed today's known attempts.
insert into public.ticket_export_attempt_days(account_id,attempt_day,attempts)
select i.account_id,i.export_quota_day,count(*)::integer
from public.operation_intents i join public.accounts a on a.id=i.account_id
where i.operation='export' and i.export_quota_day=(statement_timestamp() at time zone 'UTC')::date
group by i.account_id,i.export_quota_day;
