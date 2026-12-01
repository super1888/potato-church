-- In-flight mail delivery is separate from the last challenge a browser can verify.
create table public.otp_dispatches (
  email_key text primary key,
  attempt_hash text not null,
  lease_until timestamptz not null
);
create index otp_dispatches_expiry on public.otp_dispatches(lease_until);
alter table public.otp_dispatches enable row level security;
revoke all on public.otp_dispatches from public;
do $$
declare browser_role text;
begin
  foreach browser_role in array array['anon','authenticated'] loop
    if exists (select 1 from pg_roles where rolname=browser_role) then
      execute format('revoke all on public.otp_dispatches from %I',browser_role);
    end if;
  end loop;
end;
$$;
