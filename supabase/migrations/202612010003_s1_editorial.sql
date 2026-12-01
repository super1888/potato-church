-- Editorial decisions concern a named immutable version. An author grant remains independent.
alter table public.works drop constraint works_state_check,
  add constraint works_state_check check (state in ('private','published','withdrawn','moderated'));

create table public.editorial_decisions (
  id uuid primary key default gen_random_uuid(),
  editor_id uuid not null references public.accounts(id),
  operation text not null check (operation in ('feature','takedown')),
  intent_key uuid not null,
  work_id uuid not null references public.works(id),
  version_id uuid not null,
  reason text not null check (length(btrim(reason)) between 1 and 1500),
  decided_at timestamptz not null default now(),
  foreign key (work_id,version_id) references public.content_versions(work_id,id),
  unique(editor_id,operation,intent_key),
  unique(work_id,version_id,operation)
);
alter table public.editorial_decisions enable row level security;

alter table public.operation_intents drop constraint operation_intents_rights_kind_check,
  add constraint operation_intents_rights_kind_check check (rights_kind in ('access','withdraw','delete','editorial_review')),
  add column rights_editorial_decision_id uuid references public.editorial_decisions(id),
  add constraint rights_review_target check ((rights_kind is not distinct from 'editorial_review') = (rights_editorial_decision_id is not null));

create function public.decide_s1_editorial(
  p_editor uuid, p_action text, p_intent uuid, p_work uuid, p_version uuid, p_reason text
) returns uuid language plpgsql security invoker set search_path = pg_catalog, public as $$
declare
  earlier public.editorial_decisions%rowtype;
  target public.works%rowtype;
  decision_id uuid;
begin
  p_reason := btrim(p_reason);
  if p_reason is null or length(p_reason) not between 1 and 1500 or p_action not in ('feature','takedown') then
    raise exception 'INVALID_DECISION' using errcode='22023';
  end if;
  perform pg_advisory_xact_lock(hashtextextended(p_editor::text || p_action || p_intent::text, 0));
  select * into earlier from public.editorial_decisions
    where editor_id=p_editor and operation=p_action and intent_key=p_intent;
  if found then
    if earlier.work_id <> p_work or earlier.version_id <> p_version or earlier.reason <> p_reason then
      raise exception 'INTENT_MISMATCH' using errcode='22023';
    end if;
    return earlier.id;
  end if;
  select * into target from public.works where id=p_work for update;
  if not found then raise exception 'WORK_NOT_FOUND' using errcode='22023'; end if;
  if target.current_version_id is distinct from p_version then raise exception 'VERSION_CHANGED' using errcode='22023'; end if;
  if target.state <> 'published' then raise exception 'WORK_NOT_PUBLIC' using errcode='22023'; end if;
  if p_editor=target.owner_id then raise exception 'INDEPENDENT_EDITOR_REQUIRED' using errcode='42501'; end if;
  if exists (select 1 from public.editorial_decisions where work_id=p_work and version_id=p_version and operation=p_action)
    or (p_action='feature' and exists (select 1 from public.rank_evidence where canonical_work_id=p_work
      and source_kind='featured' and source_version_id=p_version and status='accepted')) then
    raise exception 'ALREADY_DECIDED' using errcode='22023';
  end if;
  insert into public.editorial_decisions(editor_id,operation,intent_key,work_id,version_id,reason)
    values (p_editor,p_action,p_intent,p_work,p_version,p_reason) returning id into decision_id;
  if p_action='feature' then
    insert into public.rank_evidence(canonical_work_id,source_kind,source_id,source_version_id,actor_id,review_id,reason)
      values (p_work,'featured',decision_id,p_version,p_editor,decision_id,p_reason);
  else
    update public.works set state='moderated', revision=revision+1 where id=p_work;
    update public.rank_evidence set status='withdrawn' where canonical_work_id=p_work and source_kind='featured'
      and source_version_id=p_version and status='accepted';
  end if;
  return decision_id;
end;
$$;
revoke all on public.editorial_decisions from public;
revoke all on function public.decide_s1_editorial(uuid,text,uuid,uuid,uuid,text) from public;
do $$
declare browser_role text;
begin
  foreach browser_role in array array['anon','authenticated'] loop
    if exists (select 1 from pg_roles where rolname=browser_role) then
      execute format('revoke all on public.editorial_decisions from %I',browser_role);
      execute format('revoke all on function public.decide_s1_editorial(uuid,text,uuid,uuid,uuid,text) from %I',browser_role);
    end if;
  end loop;
end;
$$;
