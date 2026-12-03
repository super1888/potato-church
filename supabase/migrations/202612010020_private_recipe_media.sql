create table public.recipe_media (
  id uuid primary key default gen_random_uuid(),
  object_key uuid not null unique default gen_random_uuid(),
  owner_id uuid not null references public.accounts(id) on delete cascade,
  work_id uuid not null,
  version_id uuid not null,
  use_object_id uuid not null references public.use_objects(id) on delete cascade,
  upload_id uuid not null references public.operation_intents(id) on delete cascade,
  execution_generation integer not null check(execution_generation>0),
  state text not null default 'processing' check(state in ('processing','ready','withdrawn','discarded')),
  revision integer not null default 1 check(revision>0),
  width integer,
  height integer,
  byte_length integer,
  sha256 text,
  created_at timestamptz not null default clock_timestamp(),
  foreign key(work_id,version_id) references public.content_versions(work_id,id) on delete cascade,
  foreign key(owner_id,version_id) references public.content_versions(author_id,id) on delete cascade,
  unique(upload_id,execution_generation),
  unique(id,use_object_id),
  check (state not in ('ready','withdrawn') or (width between 1 and 1600 and height between 1 and 1600 and
    byte_length between 1 and 4194304 and sha256 ~ '^[0-9a-f]{64}$') is true)
);
create index recipe_media_version on public.recipe_media(work_id,version_id);
create index recipe_media_use on public.recipe_media(use_object_id);
create index recipe_media_author on public.recipe_media(owner_id,version_id);
create index recipe_media_cleanup on public.recipe_media(created_at) where state in ('processing','discarded');

create table public.recipe_media_grants (
  media_id uuid not null,
  use_object_id uuid not null,
  purpose text not null check(purpose in ('display','export')),
  state text not null check(state in ('granted','withdrawn')),
  revision integer not null default 1 check(revision>0),
  primary key(media_id,use_object_id,purpose),
  foreign key(media_id,use_object_id) references public.recipe_media(id,use_object_id) on delete cascade
);

alter table public.ticket_exports add column media_ids uuid[] check(media_ids is null or cardinality(media_ids)>0);
alter table public.recipe_media enable row level security;
alter table public.recipe_media_grants enable row level security;
revoke all on public.recipe_media,public.recipe_media_grants from public;
do $roles$
declare role_name text;
begin
  foreach role_name in array array['anon','authenticated'] loop
    if exists(select 1 from pg_roles where rolname=role_name) then
      execute format('revoke all on public.recipe_media,public.recipe_media_grants from %I',role_name);
    end if;
  end loop;
end $roles$;
