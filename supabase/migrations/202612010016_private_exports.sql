alter table public.operation_intents drop constraint operation_intents_operation_check,
  add constraint operation_intents_operation_check check(operation in
    ('publish','withdraw','rights','reply','version','reaction','settings','report','create_duo','publish_duo',
     'set_grant','withdraw_grants','editorial_request','editorial_resolve','ai_budget_update','ai_request',
     'create_shrine','publish_shrine','export')),
  add column export_request jsonb check ((operation='export')=(export_request is not null)),
  add column envelope_fields jsonb check (envelope_fields is null or
    (operation='export' and state='failed' and error_code='EXPORT_ENVELOPE' and jsonb_typeof(envelope_fields)='object'));

-- Immutable version bodies already admit personal recipes. Validate their structured
-- payload for new writes without retroactively changing pre-S5 records.
alter table public.content_versions add constraint personal_recipe_structure check (
  stamp_code <> 'personal_recipe' or not body ? 'recipe' or (
    content_kind='original' and not is_ai and
    jsonb_typeof(body#>'{recipe,name}')='string' and (body#>>'{recipe,name}') ~ '[^[:space:]]' and
    jsonb_typeof(body#>'{recipe,minutes}')='number' and (body#>>'{recipe,minutes}') ~ '^[1-9][0-9]*$' and
    jsonb_typeof(body#>'{recipe,servings}')='number' and (body#>>'{recipe,servings}') ~ '^[1-9][0-9]*$' and
    jsonb_typeof(body#>'{recipe,ingredients}')='array' and jsonb_array_length(body#>'{recipe,ingredients}')>0 and
    jsonb_array_length(body#>'{recipe,ingredients}')=jsonb_array_length(jsonb_path_query_array(body,
      '$.recipe.ingredients[*] ? (@.type() == "string" && @ like_regex "[^[:space:]]")')) and
    jsonb_typeof(body#>'{recipe,steps}')='array' and jsonb_array_length(body#>'{recipe,steps}')>0 and
    jsonb_array_length(body#>'{recipe,steps}')=jsonb_array_length(jsonb_path_query_array(body,
      '$.recipe.steps[*] ? (@.type() == "string" && @ like_regex "[^[:space:]]")'))
  ) is true) not valid;

-- One committed result per intent. Store private PNG bytes beside their page manifest
-- so pixels, authorization evidence and the operation's success share a commit.
create table public.ticket_exports (
  id uuid primary key references public.operation_intents(id),
  account_id uuid not null references public.accounts(id),
  use_object_id uuid not null references public.use_objects(id),
  locale text not null check(locale in ('zh','en')),
  version_ids uuid[] not null check(cardinality(version_ids)>0),
  block_ids text[],
  excerpt boolean not null,
  dependency_manifest jsonb not null check(jsonb_typeof(dependency_manifest)='object')
);
create index ticket_exports_account on public.ticket_exports(account_id);
create index ticket_exports_object on public.ticket_exports(use_object_id);
create table public.ticket_export_pages (
  export_id uuid not null references public.ticket_exports(id),
  page_number smallint not null check(page_number between 1 and 4),
  version_ids uuid[] not null check(cardinality(version_ids)>0),
  content_range text not null,
  png bytea not null check(octet_length(png)>0),
  primary key(export_id,page_number)
);
alter table public.ticket_exports enable row level security;
alter table public.ticket_export_pages enable row level security;
revoke all on public.ticket_exports, public.ticket_export_pages from public;
-- Retiring and restoring a citation can make a shrine answer visible again.
-- A ticket issued under the old citation revision must stay retired.
alter table public.authoritative_sources add column revision bigint not null default 1 check(revision>0);
create function public.advance_authoritative_source_revision() returns trigger
  language plpgsql set search_path=pg_catalog as $$
begin
  if new is distinct from old then
    new.revision := old.revision + 1;
  end if;
  return new;
end;
$$;
revoke all on function public.advance_authoritative_source_revision() from public;
create trigger authoritative_source_revision before update on public.authoritative_sources
  for each row execute function public.advance_authoritative_source_revision();

-- The Web role can lock cited rows without UPDATE privilege on the catalog.
create function public.lock_ticket_fact_sources(object_id uuid, sentence_ids uuid[])
  returns table(id text,revision bigint)
  language sql security definer set search_path=pg_catalog as $$
    select s.id,s.revision from public.authoritative_sources s where s.id in (
      select claim->>'sourceId' from public.use_objects u
      join public.works w on w.id=u.host_work_id
      join public.work_parts p on p.container_version_id=w.current_version_id
      join public.content_versions v on v.id=p.sentence_version_id and v.work_id=w.id
      cross join lateral jsonb_array_elements(v.body->'claims') claim
      where u.id=object_id and u.kind='shrine' and v.content_kind='shrine_fact' and v.id=any(sentence_ids)
    ) order by s.id for share;
$$;
revoke all on function public.lock_ticket_fact_sources(uuid,uuid[]) from public;
do $roles$
declare browser_role text;
begin
  foreach browser_role in array array['anon','authenticated'] loop
    if exists(select 1 from pg_roles where rolname=browser_role) then
      execute format('revoke all on function public.advance_authoritative_source_revision() from %I',browser_role);
      execute format('revoke all on function public.lock_ticket_fact_sources(uuid,uuid[]) from %I',browser_role);
      execute format('revoke all on public.ticket_exports, public.ticket_export_pages from %I',browser_role);
    end if;
  end loop;
end $roles$;
