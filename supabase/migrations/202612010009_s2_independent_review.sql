-- Only the maintenance connection submits or adjudicates cases. Assignment is kept
-- outside the public API. Existing S1 decisions and their appeal IDs remain valid.
alter table public.editorial_decisions drop constraint editorial_decisions_operation_check,
  add constraint editorial_decisions_operation_check check (operation in ('feature','rewrite','takedown'));

create table public.editorial_reviewers (
  account_id uuid primary key references public.accounts(id),
  available boolean not null default true
);
create table public.editorial_conflicts (
  reviewer_id uuid not null references public.accounts(id),
  author_id uuid not null references public.accounts(id),
  primary key (reviewer_id,author_id)
);
create table public.editorial_cases (
  id uuid primary key default gen_random_uuid(),
  requester_id uuid not null references public.accounts(id),
  intent_key uuid not null,
  operation text not null check(operation in ('feature','rewrite','takedown')),
  work_id uuid not null references public.works(id),
  version_id uuid not null,
  work_revision integer not null check (work_revision >= 1),
  reason text not null check(length(btrim(reason)) between 1 and 1500),
  state text not null default 'pending_independent_review'
    check(state in ('pending_independent_review','approved','dismissed')),
  reviewer_id uuid references public.editorial_reviewers(account_id),
  unique(requester_id,operation,intent_key),
  foreign key(work_id,version_id) references public.content_versions(work_id,id),
  check((state='pending_independent_review')=(reviewer_id is null)),
  check(requester_id<>reviewer_id)
);
create index editorial_pending on public.editorial_cases(work_id) where state='pending_independent_review';

-- Bind each private notice and appeal to the affected authors at decision time.
create table public.editorial_notice_recipients (
  account_id uuid not null references public.accounts(id),
  decision_id uuid not null references public.editorial_decisions(id),
  primary key (account_id,decision_id)
);
insert into public.editorial_notice_recipients(account_id,decision_id)
  select w.owner_id,d.id from public.editorial_decisions d join public.works w on w.id=d.work_id
  where d.operation='takedown';

-- Keep the S1 signature. A new call lodges a proposal; it can never adjudicate itself.
create or replace function public.decide_s1_editorial(
  p_editor uuid, p_action text, p_intent uuid, p_work uuid, p_version uuid, p_reason text
) returns uuid language plpgsql security invoker set search_path = pg_catalog, public as $$
declare
  previous record;
  target public.works%rowtype;
  case_id uuid;
begin
  p_reason:=btrim(p_reason);
  if p_reason is null or length(p_reason) not between 1 and 1500 or p_action not in ('feature','rewrite','takedown') then
    raise exception 'INVALID_DECISION' using errcode='22023';
  end if;
  perform pg_advisory_xact_lock(hashtextextended(p_editor::text || p_action || p_intent::text,0));
  select id, work_id, version_id, reason into previous from public.editorial_cases
    where requester_id=p_editor and operation=p_action and intent_key=p_intent;
  if not found then
    select id, work_id, version_id, reason into previous from public.editorial_decisions
      where editor_id=p_editor and operation=p_action and intent_key=p_intent;
  end if;
  if found then
    if (previous.work_id,previous.version_id,previous.reason) is distinct from (p_work,p_version,p_reason) then
      raise exception 'INTENT_MISMATCH' using errcode='22023';
    end if;
    return previous.id;
  end if;
  select * into target from public.works where id=p_work for update;
  if not found then raise exception 'WORK_NOT_FOUND' using errcode='22023'; end if;
  if target.current_version_id<>p_version then raise exception 'VERSION_CHANGED' using errcode='22023'; end if;
  if target.state<>'published' then raise exception 'WORK_NOT_PUBLIC' using errcode='22023'; end if;
  insert into public.editorial_cases(requester_id,intent_key,operation,work_id,version_id,work_revision,reason)
    values(p_editor,p_intent,p_action,p_work,p_version,target.revision,p_reason) returning id into case_id;
  return case_id;
end;
$$;

create function public.resolve_s2_editorial(p_reviewer uuid,p_case uuid,p_verdict text)
returns text language plpgsql security invoker set search_path=pg_catalog,public as $$
declare
  c public.editorial_cases%rowtype;
  w public.works%rowtype;
begin
  if p_verdict not in ('approved','dismissed') or p_verdict is null then raise exception 'INVALID_DECISION'; end if;
  select * into strict c from public.editorial_cases where id=p_case for update;
  if c.state<>'pending_independent_review' then
    if c.reviewer_id<>p_reviewer or c.state<>p_verdict then raise exception 'ALREADY_DECIDED'; end if;
    return c.state;
  end if;
  select * into strict w from public.works where id=c.work_id for update;
  -- Serialize conflict-registry changes against this final determination.
  lock table public.editorial_conflicts in share mode;
  perform 1 from public.editorial_reviewers where account_id=p_reviewer and available for share;
  if not found or p_reviewer=c.requester_id or exists (
    select 1 from (
      select w.owner_id as id union select c.requester_id union
      select v.author_id from public.work_parts p join public.content_versions v on v.id=p.sentence_version_id
        where p.container_version_id=c.version_id
    ) involved where involved.id=p_reviewer or exists (select 1 from public.editorial_conflicts
      where (reviewer_id=p_reviewer and author_id=involved.id) or (author_id=p_reviewer and reviewer_id=involved.id))
  ) then return c.state; end if;
  if p_verdict='approved' then
    if w.current_version_id<>c.version_id or w.revision<>c.work_revision then raise exception 'VERSION_CHANGED'; end if;
    if w.state<>'published' then raise exception 'WORK_NOT_PUBLIC'; end if;
    if exists(select 1 from public.editorial_decisions where work_id=w.id and version_id=c.version_id and operation=c.operation)
      or (c.operation='feature' and exists(select 1 from public.rank_evidence where canonical_work_id=w.id
          and source_version_id=c.version_id and source_kind='featured' and status='accepted')) then raise exception 'ALREADY_DECIDED'; end if;
    insert into public.editorial_decisions(id,editor_id,operation,intent_key,work_id,version_id,reason)
      values(c.id,p_reviewer,c.operation,c.id,w.id,c.version_id,c.reason);
    if c.operation in ('rewrite','takedown') then
      insert into public.editorial_notice_recipients(account_id,decision_id)
        select w.owner_id,c.id
        union
        select v.author_id,c.id from public.publication_parts selected
          join public.work_parts p using(container_version_id,position)
          join public.content_versions v on v.id=p.sentence_version_id
        where selected.container_version_id=c.version_id;
    end if;
    if c.operation='feature' then
      insert into public.rank_evidence(canonical_work_id,source_kind,source_id,source_version_id,actor_id,review_id,reason)
        values(w.id,'featured',c.id,c.version_id,p_reviewer,c.id,c.reason);
    elsif c.operation='takedown' then
      update public.works set state='moderated',revision=revision+1 where id=w.id;
      update public.rank_evidence set status='withdrawn' where canonical_work_id=w.id and source_kind='featured' and status='accepted';
    end if;
  end if;
  update public.editorial_cases set state=p_verdict,reviewer_id=p_reviewer where id=c.id;
  return p_verdict;
end;
$$;
alter table public.editorial_notice_recipients enable row level security;
alter table public.editorial_reviewers enable row level security;
alter table public.editorial_conflicts enable row level security;
alter table public.editorial_cases enable row level security;
revoke all on public.editorial_reviewers,public.editorial_conflicts,public.editorial_cases,public.editorial_notice_recipients from public;
revoke all on function public.resolve_s2_editorial(uuid,uuid,text),public.decide_s1_editorial(uuid,text,uuid,uuid,uuid,text) from public;
do $$
declare r text;
begin
  foreach r in array array['anon','authenticated'] loop
    if exists(select 1 from pg_roles where rolname=r) then
      execute format('revoke all on public.editorial_reviewers,public.editorial_conflicts,public.editorial_cases,public.editorial_notice_recipients from %I',r);
      execute format('revoke all on function public.resolve_s2_editorial(uuid,uuid,text),public.decide_s1_editorial(uuid,text,uuid,uuid,uuid,text) from %I',r);
    end if;
  end loop;
end;
$$;
