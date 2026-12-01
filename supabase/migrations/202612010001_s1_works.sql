-- Supabase provides auth.users. The local runner creates its compatible identity table first.
create table public.accounts (
  id uuid primary key references auth.users(id),
  nickname text,
  taste text
);

create table public.auth_challenges (
  email_key text primary key,
  challenge_hash text not null unique,
  issued_at timestamptz not null default now(),
  expires_at timestamptz not null,
  attempts integer not null default 0 check (attempts >= 0)
);
alter table public.auth_challenges enable row level security;

create table public.works (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references public.accounts(id),
  current_version_id uuid,
  state text not null default 'private' check (state in ('private', 'published', 'withdrawn')),
  revision integer not null default 0 check (revision >= 0),
  published_at timestamptz,
  check (state <> 'published' or (current_version_id is not null and published_at is not null))
);
create index works_owner on public.works(owner_id);
create index works_published on public.works(published_at desc, id desc) where state = 'published';

create table public.use_objects (
  id uuid primary key default gen_random_uuid(),
  host_work_id uuid not null unique references public.works(id),
  owner_id uuid not null references public.accounts(id),
  revision integer not null default 1 check (revision > 0),
  kind text not null check (kind in ('single', 'duo', 'shrine'))
);

create table public.content_versions (
  id uuid primary key default gen_random_uuid(),
  work_id uuid not null references public.works(id),
  seq integer not null check (seq > 0),
  author_id uuid not null references public.accounts(id),
  locale text not null check (locale in ('zh', 'en')),
  stamp_code text not null check (stamp_code in ('fiction','personal_recipe','sourced_fact','ai_recipe','shop_poi')),
  author_kind text not null default 'human' check (author_kind in ('human','official_ai')),
  is_ai boolean not null default false,
  provenance jsonb not null default '{}'::jsonb check (jsonb_typeof(provenance) = 'object'),
  body jsonb not null check (jsonb_typeof(body) = 'object'),
  check (stamp_code <> 'fiction' or author_kind <> 'human' or
    (body ?& array['subject','reason','conclusion'] and
     length(trim(body->>'subject')) > 0 and length(trim(body->>'reason')) > 0 and length(trim(body->>'conclusion')) > 0)),
  credit text not null check (length(trim(credit)) > 0),
  source_version_id uuid,
  unique (work_id, seq),
  unique (work_id, id),
  unique (author_id, id),
  foreign key (work_id, source_version_id) references public.content_versions(work_id, id),
  check (source_version_id is distinct from id)
);
create index content_versions_translation on public.content_versions(source_version_id, locale, seq desc);
alter table public.works add constraint works_current_version_same_work
  foreign key (id, current_version_id) references public.content_versions(work_id, id);

create function public.reject_version_update() returns trigger language plpgsql as $$
begin
  raise exception 'Content versions are immutable' using errcode = '23514';
end;
$$;
create trigger immutable_content before update on public.content_versions
  for each row execute function public.reject_version_update();

create table public.work_parts (
  container_version_id uuid not null references public.content_versions(id),
  position integer not null check (position > 0),
  sentence_version_id uuid not null references public.content_versions(id),
  primary key (container_version_id, position)
);
create index work_parts_sentence on public.work_parts(sentence_version_id);

create table public.sentence_grants (
  id uuid primary key default gen_random_uuid(),
  speaker_id uuid not null,
  sentence_version_id uuid not null,
  use_object_id uuid not null references public.use_objects(id),
  purpose text not null check (purpose in ('display', 'export', 'ai_submit')),
  state text not null check (state in ('granted', 'withdrawn')),
  revision integer not null default 1 check (revision > 0),
  foreign key (speaker_id, sentence_version_id) references public.content_versions(author_id, id),
  unique (speaker_id, sentence_version_id, use_object_id, purpose)
);
create index grants_by_object on public.sentence_grants(use_object_id, purpose, state);
create index grants_by_sentence on public.sentence_grants(sentence_version_id, state);

-- Only an editorial decision supplies a featured reason. Publication alone never inserts this row.
create table public.rank_evidence (
  id uuid primary key default gen_random_uuid(),
  canonical_work_id uuid not null references public.works(id),
  source_kind text not null check (source_kind in ('featured','remake','sourced_addition')),
  source_id uuid not null,
  source_version_id uuid not null,
  actor_id uuid not null references public.accounts(id),
  review_id uuid not null default gen_random_uuid(),
  status text not null default 'accepted' check (status in ('accepted', 'withdrawn')),
  reason text not null check (length(trim(reason)) > 0),
  foreign key (canonical_work_id, source_version_id) references public.content_versions(work_id,id),
  unique(canonical_work_id, source_kind, source_id)
);
create index rank_evidence_source on public.rank_evidence(source_kind, source_id);
create index rank_evidence_actor on public.rank_evidence(actor_id);

create table public.operation_intents (
  id uuid primary key default gen_random_uuid(),
  account_id uuid not null references auth.users(id),
  operation text not null check (operation in ('publish', 'withdraw')),
  intent_key text not null check (length(intent_key) between 1 and 128),
  digest text not null,
  state text not null default 'pending' check (state in ('pending', 'succeeded', 'failed')),
  execution_generation integer not null default 1,
  lease_until timestamptz not null default (clock_timestamp() + interval '10 seconds'),
  result_work_id uuid references public.works(id),
  http_status integer,
  error_code text,
  unique (account_id, operation, intent_key),
  check ((state = 'pending' and http_status is null and result_work_id is null and error_code is null)
    or (state = 'succeeded' and http_status in (200,201) and result_work_id is not null and error_code is null)
    or (state = 'failed' and http_status between 400 and 499 and error_code is not null))
);
create index intents_work on public.operation_intents(result_work_id);

-- Browser roles have no direct policies. These invoker functions also require the server's table privileges.
alter table public.accounts enable row level security;
alter table public.works enable row level security;
alter table public.content_versions enable row level security;
alter table public.use_objects enable row level security;
alter table public.work_parts enable row level security;
alter table public.sentence_grants enable row level security;
alter table public.rank_evidence enable row level security;
alter table public.operation_intents enable row level security;

create function public.create_s1_work(
  p_work_id uuid, p_author uuid, p_locale text, p_subject text, p_reason text,
  p_conclusion text, p_credit text
) returns uuid language plpgsql security invoker set search_path = pg_catalog, public as $$
declare
  v_object uuid;
  v_version uuid;
begin
  insert into public.works(id, owner_id) values (p_work_id, p_author);
  insert into public.use_objects(host_work_id, owner_id, kind) values (p_work_id, p_author, 'single') returning id into v_object;
  insert into public.content_versions(work_id, seq, author_id, locale, stamp_code, body, credit)
    values (p_work_id, 1, p_author, p_locale, 'fiction', jsonb_build_object('subject',p_subject,'reason',p_reason,'conclusion',p_conclusion), p_credit)
    returning id into v_version;
  insert into public.work_parts(container_version_id, position, sentence_version_id) values (v_version, 1, v_version);
  insert into public.sentence_grants(speaker_id, sentence_version_id, use_object_id, purpose, state)
    values (p_author, v_version, v_object, 'display', 'granted');
  update public.works set current_version_id = v_version, state = 'published',
    revision = 1, published_at = clock_timestamp() where id = p_work_id;
  return v_version;
end;
$$;

-- Trusted editorial seed for a separately credited and separately authorized translation of the same work.
create function public.create_s1_translation(
  p_work_id uuid, p_author uuid, p_locale text, p_subject text, p_reason text,
  p_conclusion text, p_credit text
) returns uuid language plpgsql security invoker set search_path = pg_catalog, public as $$
declare
  v_source uuid;
  v_object uuid;
  v_version uuid;
begin
  select w.current_version_id, u.id into strict v_source, v_object
    from public.works w join public.use_objects u on u.host_work_id = w.id
    join public.content_versions orig on orig.id = w.current_version_id
    where w.id = p_work_id and w.owner_id = p_author and w.state = 'published'
      and orig.locale <> p_locale for update of w;
  insert into public.content_versions(work_id, seq, author_id, locale, stamp_code, body, credit, source_version_id)
    select p_work_id, max(seq) + 1, p_author, p_locale, 'fiction', jsonb_build_object('subject',p_subject,'reason',p_reason,'conclusion',p_conclusion), p_credit, v_source
    from public.content_versions where work_id = p_work_id returning id into v_version;
  insert into public.work_parts(container_version_id, position, sentence_version_id) values (v_version, 1, v_version);
  insert into public.sentence_grants(speaker_id, sentence_version_id, use_object_id, purpose, state)
    values (p_author, v_version, v_object, 'display', 'granted');
  update public.works set revision = revision + 1 where id = p_work_id;
  return v_version;
end;
$$;

revoke all on function public.create_s1_work(uuid,uuid,text,text,text,text,text),
  public.create_s1_translation(uuid,uuid,text,text,text,text,text) from public;
-- Supabase may also grant direct privileges by default to its browser roles.
do $$
declare
  browser_role text;
begin
  foreach browser_role in array array['anon','authenticated'] loop
    if exists (select 1 from pg_roles where rolname = browser_role) then
      execute format('revoke all on public.accounts, public.auth_challenges, public.works, public.use_objects, public.work_parts, public.content_versions,
        public.sentence_grants, public.rank_evidence, public.operation_intents from %I', browser_role);
      execute format('revoke all on function public.create_s1_work(uuid,uuid,text,text,text,text,text),
        public.create_s1_translation(uuid,uuid,text,text,text,text,text) from %I', browser_role);
    end if;
  end loop;
end;
$$;
