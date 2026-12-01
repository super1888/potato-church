-- A publication names the exact container version and the positions chosen by its owner.
-- Its text, signatures and grant states are never copied into the publication.
alter table public.use_objects add unique (id, host_work_id);
create table public.publications (
  use_object_id uuid primary key,
  host_work_id uuid not null,
  container_version_id uuid not null,
  unique (use_object_id, container_version_id),
  foreign key (use_object_id, host_work_id) references public.use_objects(id, host_work_id),
  foreign key (host_work_id, container_version_id) references public.content_versions(work_id, id)
);
create table public.publication_parts (
  use_object_id uuid not null,
  container_version_id uuid not null,
  position integer not null,
  primary key (use_object_id, position),
  foreign key (use_object_id, container_version_id) references public.publications(use_object_id, container_version_id),
  foreign key (container_version_id, position) references public.work_parts(container_version_id, position)
);
alter table public.publications enable row level security;
alter table public.publication_parts enable row level security;
revoke all on public.publications, public.publication_parts from public;
do $$
declare browser_role text;
begin
  foreach browser_role in array array['anon','authenticated'] loop
    if exists(select 1 from pg_roles where rolname=browser_role) then
      execute format('revoke all on public.publications, public.publication_parts from %I', browser_role);
    end if;
  end loop;
end;
$$;
