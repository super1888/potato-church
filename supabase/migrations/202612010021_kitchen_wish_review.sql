-- 0019 did not store authors. Legacy wishes keep their votes and have no author
-- withdrawal action. They can be reported and independently reviewed.
alter table public.kitchen_wishes
  add column creator_id uuid references public.accounts(id) on delete set null,
  add column state text not null default 'active' check(state in ('active','withdrawn','moderated')),
  add unique(id,source_work_id);
create index kitchen_wishes_creator on public.kitchen_wishes(creator_id,source_work_id);

create function public.withdraw_wish_on_account_deletion() returns trigger
language plpgsql security invoker set search_path=pg_catalog,public as $$
begin
  new.state:='withdrawn';
  return new;
end;
$$;
create trigger kitchen_wishes_deleted_creator before update of creator_id on public.kitchen_wishes
  for each row when (old.creator_id is not null and new.creator_id is null and old.state='active')
  execute function public.withdraw_wish_on_account_deletion();

alter table public.operation_intents drop constraint operation_intents_operation_check,
  add constraint operation_intents_operation_check check(operation in
    ('publish','withdraw','rights','reply','version','reaction','settings','report','create_duo','publish_duo',
     'set_grant','withdraw_grants','editorial_request','editorial_resolve','ai_budget_update','ai_request',
     'create_shrine','publish_shrine','export','kitchen_vote','kitchen_claim','kitchen_wish_withdraw',
     'photo_upload','photo_grant','photo_withdraw'));

alter table public.reports add column wish_id uuid,
  add foreign key(wish_id,work_id) references public.kitchen_wishes(id,source_work_id);
create index reports_wish on public.reports(wish_id) where wish_id is not null;

alter table public.editorial_cases drop constraint editorial_cases_operation_check,
  add column wish_report_id uuid unique references public.reports(id),
  add constraint editorial_cases_operation_check check (
    (operation in ('feature','rewrite','takedown') and wish_report_id is null) or
    (operation='wish_takedown' and wish_report_id is not null));

create function public.request_kitchen_wish_review(p_editor uuid,p_intent uuid,p_report uuid,p_reason text)
returns uuid language plpgsql security invoker set search_path=pg_catalog,public as $$
declare
  previous public.editorial_cases%rowtype;
  reviewed record;
  case_id uuid;
begin
  p_reason:=btrim(p_reason);
  if p_reason is null or length(p_reason) not between 1 and 1500 then raise exception 'INVALID_DECISION'; end if;
  perform pg_advisory_xact_lock(hashtextextended(p_editor::text || 'wish_takedown' || p_intent::text,0));
  select * into previous from public.editorial_cases
    where requester_id=p_editor and operation='wish_takedown' and intent_key=p_intent;
  if found then
    if (previous.wish_report_id,previous.reason) is distinct from (p_report,p_reason) then raise exception 'INTENT_MISMATCH'; end if;
    return previous.id;
  end if;
  select q.source_work_id,q.source_version_id,w.revision into strict reviewed
    from public.reports r join public.kitchen_wishes q on q.id=r.wish_id
    join public.works w on w.id=q.source_work_id where r.id=p_report for update of w;
  if exists(select 1 from public.editorial_cases where wish_report_id=p_report) then raise exception 'ALREADY_DECIDED'; end if;
  insert into public.editorial_cases(requester_id,intent_key,operation,work_id,version_id,work_revision,reason,wish_report_id)
    values(p_editor,p_intent,'wish_takedown',reviewed.source_work_id,reviewed.source_version_id,reviewed.revision,p_reason,p_report)
    returning id into case_id;
  return case_id;
end;
$$;

create or replace function public.resolve_s2_editorial(p_reviewer uuid,p_case uuid,p_verdict text)
returns text language plpgsql security invoker set search_path=pg_catalog,public as $$
declare
  c public.editorial_cases%rowtype;
  w public.works%rowtype;
  reported_wish uuid;
  wish_creator uuid;
  reporter uuid;
begin
  if p_verdict not in ('approved','dismissed') or p_verdict is null then raise exception 'INVALID_DECISION'; end if;
  select * into strict c from public.editorial_cases where id=p_case for update;
  if c.state<>'pending_independent_review' then
    if c.reviewer_id<>p_reviewer or c.state<>p_verdict then raise exception 'ALREADY_DECIDED'; end if;
    return c.state;
  end if;
  select * into strict w from public.works where id=c.work_id for update;
  if c.operation='wish_takedown' then
    select q.id,q.creator_id,r.reporter_id into strict reported_wish,wish_creator,reporter
      from public.reports r join public.kitchen_wishes q on q.id=r.wish_id
      where r.id=c.wish_report_id and q.source_work_id=c.work_id and q.source_version_id=c.version_id;
  end if;
  lock table public.editorial_conflicts in share mode;
  perform 1 from public.editorial_reviewers where account_id=p_reviewer and available for share;
  if not found or p_reviewer=c.requester_id or exists (
    select 1 from (
      select w.owner_id as id union select c.requester_id union
      select v.author_id from public.work_parts p join public.content_versions v on v.id=p.sentence_version_id
        where p.container_version_id=c.version_id
      union select wish_creator
      union select reporter
    ) involved where involved.id=p_reviewer or exists (select 1 from public.editorial_conflicts
      where (reviewer_id=p_reviewer and author_id=involved.id) or (author_id=p_reviewer and reviewer_id=involved.id))
  ) then return c.state; end if;
  if c.operation='wish_takedown' then
    if p_verdict='approved' then
      update public.kitchen_wishes set state='moderated' where id=reported_wish and state='active';
    end if;
    update public.reports set state='reviewed' where id=c.wish_report_id;
  elsif p_verdict='approved' then
    if coalesce((select p.container_version_id from public.use_objects u join public.publications p on p.use_object_id=u.id
                 where u.host_work_id=c.work_id),
                w.current_version_id)<>c.version_id or w.revision<>c.work_revision then raise exception 'VERSION_CHANGED'; end if;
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
        where selected.container_version_id=c.version_id and not v.is_ai;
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

revoke all on function public.request_kitchen_wish_review(uuid,uuid,uuid,text),public.withdraw_wish_on_account_deletion() from public;
do $roles$
declare role_name text;
begin
  foreach role_name in array array['anon','authenticated'] loop
    if exists(select 1 from pg_roles where rolname=role_name) then
      execute format('revoke all on function public.request_kitchen_wish_review(uuid,uuid,uuid,text) from %I',role_name);
      execute format('revoke all on function public.withdraw_wish_on_account_deletion() from %I',role_name);
    end if;
  end loop;
end $roles$;
