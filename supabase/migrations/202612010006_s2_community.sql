-- Existing single-author archive records keep their original shape and version IDs.
alter table public.content_versions
  add column content_kind text not null default 'original'
    check (content_kind in ('original','reply','comment','challenge','repost','duo')),
  drop constraint content_versions_check,
  add constraint content_version_payload check (
    case
      when content_kind='duo' then body='{}'::jsonb
      when content_kind='original' and stamp_code='fiction' and author_kind='human' then
        body ?& array['subject','reason','conclusion'] and
        jsonb_typeof(body->'subject')='string' and btrim(body->>'subject')<>'' and
        jsonb_typeof(body->'reason')='string' and btrim(body->>'reason')<>'' and
        jsonb_typeof(body->'conclusion')='string' and btrim(body->>'conclusion')<>''
      when content_kind<>'original' then
        body ? 'text' and jsonb_typeof(body->'text')='string' and btrim(body->>'text')<>'' and
        (content_kind not in ('reply','challenge') or
         (body ? 'reason' and jsonb_typeof(body->'reason')='string' and btrim(body->>'reason')<>''))
      else true
    end
  );

create table public.reference_edges (
  id uuid primary key default gen_random_uuid(),
  from_version_id uuid not null references public.content_versions(id),
  to_version_id uuid not null references public.content_versions(id),
  kind text not null check (kind in ('reply','comment','challenge','repost')),
  detail text not null check (length(btrim(detail)) between 1 and 4000),
  evidence_ref uuid,
  author_id uuid not null references public.accounts(id),
  state text not null default 'active' check (state in ('active','withdrawn')),
  created_at timestamptz not null default clock_timestamp(),
  check (from_version_id<>to_version_id),
  foreign key (author_id,from_version_id) references public.content_versions(author_id,id),
  unique(from_version_id,to_version_id,kind)
);
create index references_outbound on public.reference_edges(from_version_id,kind);
create index references_inbound on public.reference_edges(to_version_id,kind);
create index references_author on public.reference_edges(author_id);

-- Authored interactions are works connected by reference_edges. Assent carries no authored sentence.
create table public.work_agreements (
  work_id uuid not null references public.works(id),
  account_id uuid not null references public.accounts(id),
  primary key (work_id,account_id)
);
create index agreements_account on public.work_agreements(account_id);
create table public.interaction_settings (
  work_id uuid primary key references public.works(id),
  chain_closed boolean not null default false,
  mute_contact boolean not null default false,
  revision integer not null default 1 check (revision>0)
);
create table public.interaction_notices (
  id uuid primary key default gen_random_uuid(),
  recipient_id uuid not null references public.accounts(id),
  work_id uuid not null references public.works(id),
  edge_id uuid not null unique references public.reference_edges(id),
  created_at timestamptz not null default clock_timestamp()
);
create index notices_recipient on public.interaction_notices(recipient_id,created_at desc,id);
create index notices_work on public.interaction_notices(work_id);
create table public.reports (
  id uuid primary key default gen_random_uuid(),
  work_id uuid not null references public.works(id),
  reporter_id uuid not null references public.accounts(id),
  reason text not null check(length(btrim(reason)) between 1 and 1500),
  created_at timestamptz not null default clock_timestamp(),
  state text not null default 'received' check(state in ('received','reviewed'))
);
create index reports_work on public.reports(work_id);
create index reports_reporter on public.reports(reporter_id);

do $$
declare
  relation_name text;
  browser_role text;
begin
  foreach relation_name in array array['reference_edges','work_agreements','interaction_settings','interaction_notices','reports'] loop
    execute format('alter table public.%I enable row level security',relation_name);
    execute format('revoke all on public.%I from public',relation_name);
    foreach browser_role in array array['anon','authenticated'] loop
      if exists(select 1 from pg_roles where rolname=browser_role) then
        execute format('revoke all on public.%I from %I',relation_name,browser_role);
      end if;
    end loop;
  end loop;
end;
$$;
