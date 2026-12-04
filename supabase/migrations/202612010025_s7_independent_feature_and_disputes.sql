-- PostgreSQL chose the old name for the multi-column reset check.
do $constraint$
declare reset_check text;
begin
  select c.conname into strict reset_check from pg_constraint c join pg_attribute a
    on a.attrelid=c.conrelid and a.attnum=any(c.conkey) and a.attname='reset_at'
  where c.conrelid='public.operation_intents'::regclass and c.contype='c';
  execute format('alter table public.operation_intents drop constraint %I',reset_check);
end
$constraint$;

alter table public.operation_intents add constraint operation_intents_reset_at_check check (
    reset_at is null or (state='failed' and http_status=429 and
      (operation='ai_request' or (operation in ('report','rank_appeal') and error_code='CONTRIBUTION_DISPUTE_LIMIT')))
  );

alter table public.contribution_reviews
  drop constraint contribution_reviews_kind_check,
  add constraint contribution_reviews_kind_check check(kind in ('qualification','report','appeal','editorial_takedown')),
  add column ledger_kind text generated always as (
    case when evidence_id is not null then 'evidence' when contribution_id is not null then 'base' else 'representative' end
  ) stored,
  add column ledger_item_id uuid generated always as (coalesce(evidence_id,contribution_id,work_id)) stored,
  add column coalesced_into uuid references public.contribution_reviews(id),
  add check(coalesced_into is null or (coalesced_into<>id and closed_at is not null and kind in ('report','appeal'))),
  add column editorial_decision_id uuid references public.editorial_decisions(id),
  add check((kind='editorial_takedown')=(editorial_decision_id is not null)
    and (kind<>'editorial_takedown' or (closed_at is not null and evidence_id is not null)));

-- Prefer retaining an active appeal as the lead. Keep every former case ID,
-- reason and receipt, and record where the duplicate was consolidated.
with duplicate_cases as (
  select id,first_value(id) over (
    partition by requested_by,ledger_kind,ledger_item_id
    order by (kind='appeal') desc,created_at,id
  ) as lead_id
  from public.contribution_reviews where kind in ('report','appeal') and closed_at is null
)
update public.contribution_reviews r set coalesced_into=d.lead_id,closed_at=statement_timestamp()
  from duplicate_cases d where r.id=d.id and d.id<>d.lead_id;

create unique index contribution_one_open_dispute_per_reporter
  on public.contribution_reviews(requested_by,ledger_kind,ledger_item_id)
  where kind in ('report','appeal') and closed_at is null;
create index contribution_open_reports_by_item
  on public.contribution_reviews(ledger_kind,ledger_item_id)
  where kind='report' and closed_at is null;
create index contribution_daily_disputes
  on public.contribution_reviews(requested_by,created_at) where kind in ('report','appeal');

-- Both editorial entry points use the same self-review and reciprocal
-- conflict check. The callers lock the roster and registry before deciding.
create function public.s7_editorial_conflicted(p_actor uuid,p_participants uuid[])
returns boolean language sql stable set search_path=pg_catalog,public as $$
  select exists(select 1 from unnest(p_participants) involved(id)
    where involved.id=p_actor or exists(select 1 from public.editorial_conflicts c
      where (c.reviewer_id=p_actor and c.author_id=involved.id) or (c.author_id=p_actor and c.reviewer_id=involved.id)))
$$;

create or replace function public.s7_can_review(p_actor uuid,p_case uuid,p_independent boolean,p_extra_author uuid default null)
returns boolean language sql stable set search_path=pg_catalog,public as $$
  with target as (
    select r.*,p_independent or coalesce(e.source_kind='featured',false) as independent
    from public.contribution_reviews r left join public.contribution_evidence e on e.id=r.evidence_id
    where r.id=p_case
  )
  select exists (
    select 1 from target r where (
      (r.independent and exists(select 1 from public.editorial_reviewers where account_id=p_actor and available))
      or (not r.independent and exists(select 1 from public.contribution_editors where account_id=p_actor and available))
    ) and not public.s7_editorial_conflicted(p_actor,array(
      select w.owner_id from public.works w where w.id in (r.work_id,public.s7_canonical(r.work_id))
      union select v.author_id from public.content_versions v where v.id=r.version_id
      union select v.author_id from public.work_parts p join public.content_versions v on v.id=p.sentence_version_id
        where p.container_version_id=r.version_id
      union select v.author_id from public.reference_edges e join public.content_versions v on v.id=e.to_version_id
        where e.from_version_id=r.version_id and e.state='active' and e.kind<>'repost'
      union select r.requested_by where r.independent
      union select p_extra_author
    ))
  )
$$;

-- An approved legacy takedown provides the independent ruling. Keep the
-- base increment and use the canonical work's remaining evidence to settle.
create function public.s7_settle_editorial_takedown(p_case uuid) returns void
language plpgsql set search_path=pg_catalog,public as $$
declare
  decision record;
  evidence_ids uuid[];
  affected uuid[];
  prior jsonb;
begin
  select c.work_id,c.requester_id,d.editor_id,d.reason into strict decision
    from public.editorial_cases c join public.editorial_decisions d on d.id=c.id
    where c.id=p_case and c.operation='takedown' and c.state='approved'
      and d.operation='takedown' and d.editor_id=c.reviewer_id;
  select array_agg(e.id),array_agg(distinct e.canonical_work_id)
    into evidence_ids,affected
    from public.contribution_evidence e join public.rank_evidence raw on raw.id=e.rank_evidence_id
    where raw.canonical_work_id=decision.work_id and raw.source_kind='featured' and raw.status='withdrawn'
      and e.state<>'withdrawn';
  if evidence_ids is null then return; end if;
  affected:=public.s7_lock_scope(affected);
  select jsonb_object_agg(a.owner_id,jsonb_build_array(coalesce(s.points,0),coalesce(s.representatives,0),coalesce(s.level,0)))
    into prior from (select distinct owner_id from public.works where id=any(affected)) a
    left join public.contribution_standings s on s.account_id=a.owner_id;

  update public.contribution_evidence set state='withdrawn',reason=decision.reason where id=any(evidence_ids);
  perform public.s7_recompute(affected,decision.reason);

  with cases as (
    insert into public.contribution_reviews(kind,work_id,version_id,evidence_id,requested_by,reason,closed_at,editorial_decision_id)
    select 'editorial_takedown',public.s7_canonical(e.canonical_work_id),e.source_version_id,e.id,
      decision.requester_id,decision.reason,statement_timestamp(),p_case
    from public.contribution_evidence e where e.id=any(evidence_ids)
    returning id,work_id
  )
  insert into public.contribution_review_actions(case_id,actor_id,verdict,reason,standing_changes)
  select c.id,decision.editor_id,'revoked',decision.reason,jsonb_build_array(jsonb_build_object(
    'accountId',w.owner_id,'previousPoints',(prior->(w.owner_id::text)->0),'points',coalesce(s.points,0),
    'previousRepresentatives',(prior->(w.owner_id::text)->1),'representatives',coalesce(s.representatives,0),
    'previousLevel',(prior->(w.owner_id::text)->2),'level',coalesce(s.level,0)))
  from cases c join public.works w on w.id=c.work_id
  left join public.contribution_standings s on s.account_id=w.owner_id;
end;
$$;

create or replace function public.apply_s7_contribution(p_event text,p_id uuid,p_actor uuid default null,
  p_verdict text default null,p_reason text default null,p_merge_target uuid default null,p_sources_verified boolean default false)
returns jsonb language plpgsql set search_path=pg_catalog,public as $$
declare
  legacy public.rank_evidence%rowtype;
  proposal public.contribution_reviews%rowtype;
  evidence public.contribution_evidence%rowtype;
  base public.contributions%rowtype;
  destination public.contributions%rowtype;
  chosen_version uuid;
  source_work uuid;
  root_work uuid;
  new_evidence uuid;
  ledger_id uuid;
  affected uuid[];
  qualified boolean;
  independent boolean;
  related_ids uuid[]:='{}';
  changes jsonb:='[]';
begin
  perform public.s7_lock();
  if p_event='editorial_takedown' then
    perform public.s7_settle_editorial_takedown(p_id);
    return jsonb_build_object('id',p_id,'state','withdrawn');
  end if;
  if p_event='history' then
    select * into strict legacy from public.rank_evidence where id=p_id;
    if exists(select 1 from public.contribution_evidence where rank_evidence_id=legacy.id) then
      return jsonb_build_object('id',p_id,'state','existing');
    end if;
    chosen_version:=case when legacy.source_kind='featured' then public.s7_original_version(legacy.source_version_id) end;
    select work_id into root_work from public.content_versions where id=chosen_version;
    affected:=public.s7_lock_scope(array[coalesce(root_work,legacy.canonical_work_id),legacy.source_work_id]);
    qualified:=chosen_version is not null and legacy.status='accepted' and exists (
      select 1 from public.editorial_decisions d join public.s7_candidate_versions c on c.version_id=chosen_version and c.complete and not c.fact_pending
      left join public.editorial_cases r on r.id=d.id
      where d.id=legacy.source_id and d.id=legacy.review_id and d.operation='feature' and d.work_id=legacy.canonical_work_id
        and d.version_id=legacy.source_version_id and d.editor_id=legacy.actor_id and d.editor_id<>c.author_id
        and (r.id is null or (r.state='approved' and r.reviewer_id=d.editor_id))
    );
    if chosen_version is not null then ledger_id:=public.s7_candidate(chosen_version); end if;
    if qualified and (public.s7_disputed(root_work) or exists(select 1 from public.contributions
      where increment_id=ledger_id and state in ('withdrawn','merged'))) then qualified:=false; end if;
    insert into public.contribution_evidence(canonical_work_id,canonical_version_id,source_kind,source_id,source_work_id,
      source_version_id,rank_evidence_id,state,reason,qualified_at)
      values(coalesce(root_work,legacy.canonical_work_id),chosen_version,legacy.source_kind,legacy.source_id,legacy.source_work_id,
        legacy.source_version_id,legacy.id,case when qualified then 'counted' when legacy.status='withdrawn' then 'withdrawn' else 'pending' end,
        case when qualified or legacy.status='withdrawn' then left(legacy.reason,1500) else 'HISTORICAL_REVIEW_REQUIRED' end,
        case when qualified then clock_timestamp() end)
      on conflict(canonical_work_id,source_kind,source_id) do nothing returning id into new_evidence;
    if qualified and new_evidence is not null then
      perform public.s7_accept_version(chosen_version,legacy.actor_id,legacy.reason,false);
      perform public.s7_recompute(affected,legacy.reason);
    elsif new_evidence is null then
      -- A historical alias may claim a source already linked through a different
      -- raw row. Retain this row as its own unresolved archival item.
      insert into public.contribution_evidence(canonical_work_id,source_kind,source_id,source_work_id,
        source_version_id,rank_evidence_id,reason)
        values(legacy.canonical_work_id,legacy.source_kind,gen_random_uuid(),legacy.source_work_id,
          legacy.source_version_id,legacy.id,'HISTORICAL_REVIEW_REQUIRED') returning id into new_evidence;
      qualified:=false;
    end if;
    return jsonb_build_object('id',coalesce(new_evidence,p_id),'state',case when qualified then 'counted' else 'pending' end);
  end if;

  if p_event not in ('decision','decision_with_reports') or p_reason is null or length(btrim(p_reason)) not between 1 and 1500 then
    raise exception 'INVALID_DECISION';
  end if;
  select * into strict proposal from public.contribution_reviews where id=p_id for update;
  select * into evidence from public.contribution_evidence where id=proposal.evidence_id;
  independent:=proposal.kind<>'qualification' or coalesce(evidence.source_kind='featured',false);
  if p_verdict is null or p_verdict not in ('approved','dismissed','suspended','merged','revoked','restored') or
    (p_verdict='approved' and proposal.kind<>'qualification') or
    (p_verdict in ('suspended','revoked','restored','merged') and proposal.kind='qualification') or
    (p_event='decision_with_reports' and (proposal.kind<>'report' or p_verdict='suspended')) then raise exception 'INVALID_DECISION'; end if;
  if p_verdict='merged' then
    select * into destination from public.contributions where increment_id=p_merge_target;
    if not found then
      select c.* into destination from public.contributions c join public.content_versions v on v.work_id=c.canonical_work_id
        where v.id=public.s7_original_version(p_merge_target);
    end if;
    if not found or proposal.contribution_id is null or destination.increment_id=proposal.contribution_id
      or destination.state<>'counted' then raise exception 'INVALID_MERGE_TARGET'; end if;
  elsif p_merge_target is not null then raise exception 'INVALID_DECISION'; end if;
  lock table public.editorial_conflicts in share mode;
  if independent then perform 1 from public.editorial_reviewers where account_id=p_actor for share;
  else perform 1 from public.contribution_editors where account_id=p_actor for share; end if;
  if not public.s7_can_review(p_actor,p_id,independent,destination.contributor_id) then raise exception 'REVIEW_FORBIDDEN'; end if;
  if proposal.closed_at is not null then raise exception 'ALREADY_DECIDED'; end if;
  select work_id into strict source_work from public.content_versions where id=proposal.version_id;
  affected:=public.s7_lock_scope(array[proposal.work_id,source_work,destination.canonical_work_id]);
  select * into base from public.contributions where increment_id=proposal.contribution_id;
  if p_event='decision_with_reports' then
    select array(select r.id from public.contribution_reviews r
      where r.kind='report' and r.closed_at is null and r.id<>proposal.id
        and r.ledger_kind=proposal.ledger_kind and r.ledger_item_id=proposal.ledger_item_id
        and public.s7_can_review(p_actor,r.id,true,destination.contributor_id)) into related_ids;
    update public.contribution_reviews set closed_at=clock_timestamp() where id=any(related_ids);
  end if;
  if p_verdict='approved' then
    if public.s7_disputed(proposal.work_id) or public.s7_disputed(source_work) then raise exception 'RANK_DISPUTED'; end if;
    if evidence.id is not null then
      if evidence.state='withdrawn' then raise exception 'INDEPENDENT_REVIEW_REQUIRED'; end if;
      chosen_version:=case when evidence.source_kind='featured' then evidence.canonical_version_id else evidence.source_version_id end;
      if chosen_version is null then raise exception 'EVIDENCE_INCOMPLETE'; end if;
      if evidence.source_kind<>'featured' and not exists(
        select 1 from public.reference_edges e join public.content_versions origin on origin.id=e.to_version_id
        join public.content_versions response on response.id=e.from_version_id
        join public.works root on root.id=public.s7_canonical(evidence.canonical_work_id)
        where e.id=evidence.reference_id and e.state='active' and e.from_version_id=evidence.source_version_id
          and public.s7_original_version(e.to_version_id)=evidence.canonical_version_id
          and origin.author_id<>response.author_id and root.owner_id<>response.author_id
          and ((evidence.source_kind='remake' and e.kind in ('reproduction','adaptation')) or
            (evidence.source_kind='sourced_addition' and e.kind='sourced_addition'))
      ) then raise exception 'EVIDENCE_INCOMPLETE'; end if;
      perform public.s7_accept_version(chosen_version,p_actor,p_reason,p_sources_verified);
      if evidence.rank_evidence_id is null then
        if evidence.source_kind='featured' then
          if not exists(
            select 1 from public.works w join public.use_objects u on u.host_work_id=w.id and u.kind='single'
            join public.sentence_grants g on g.use_object_id=u.id and g.sentence_version_id=evidence.source_version_id
              and g.purpose='display' and g.state='granted'
            join public.sentence_grants current on current.use_object_id=u.id and current.sentence_version_id=w.current_version_id
              and current.purpose='display' and current.state='granted'
            where w.id=evidence.source_work_id and w.state='published'
          ) then raise exception 'WORK_NOT_PUBLIC'; end if;
          insert into public.editorial_decisions(id,editor_id,operation,intent_key,work_id,version_id,reason)
            values(evidence.source_id,p_actor,'feature',evidence.source_id,evidence.source_work_id,evidence.source_version_id,p_reason)
            on conflict(work_id,version_id,operation) do nothing;
          if not found then raise exception 'ALREADY_DECIDED'; end if;
          insert into public.editorial_cases(id,requester_id,intent_key,operation,work_id,version_id,work_revision,reason,state,reviewer_id)
            select evidence.source_id,proposal.requested_by,evidence.source_id,'feature',w.id,evidence.source_version_id,
              w.revision,proposal.reason,'approved',p_actor from public.works w where w.id=evidence.source_work_id;
        end if;
        insert into public.rank_evidence(canonical_work_id,source_kind,source_id,source_version_id,actor_id,review_id,reason)
          values(evidence.canonical_work_id,evidence.source_kind,evidence.source_id,evidence.source_version_id,
            p_actor,case when evidence.source_kind='featured' then evidence.source_id else proposal.id end,p_reason)
          on conflict do nothing returning id into new_evidence;
        if new_evidence is null then raise exception 'ALREADY_DECIDED'; end if;
      end if;
      update public.contribution_evidence set rank_evidence_id=coalesce(rank_evidence_id,new_evidence),
        state='counted',qualified_at=coalesce(qualified_at,clock_timestamp()),reason=p_reason where id=evidence.id and state='pending';
    else
      perform public.s7_accept_version(proposal.version_id,p_actor,p_reason,p_sources_verified);
    end if;
  elsif p_verdict='revoked' then
    if evidence.id is not null then
      update public.contribution_evidence set state='withdrawn',reason=p_reason where id=evidence.id;
    elsif base.increment_id is not null then
      update public.contributions set state='withdrawn',reason=p_reason,revision=revision+1
        where increment_id=base.increment_id and state<>'merged';
    else
      update public.contribution_evidence set state='withdrawn',reason=p_reason
        where state='counted' and public.s7_canonical(canonical_work_id)=public.s7_canonical(proposal.work_id);
    end if;
  elsif p_verdict='restored' then
    if public.s7_disputed(proposal.work_id,proposal.id) or public.s7_disputed(source_work,proposal.id) then raise exception 'RANK_DISPUTED'; end if;
    if evidence.id is not null and evidence.qualified_at is not null and evidence.state='withdrawn' then
      if exists(select 1 from public.rank_evidence where id=evidence.rank_evidence_id and status='withdrawn') then
        raise exception 'FEATURE_WITHDRAWN';
      end if;
      update public.contribution_evidence set state='counted',reason=p_reason where id=evidence.id;
    elsif base.increment_id is not null and base.qualified_at is not null and base.state='withdrawn' then
      update public.contributions set state='counted',reason=p_reason,revision=revision+1 where increment_id=base.increment_id;
    else raise exception 'INVALID_DECISION'; end if;
  elsif p_verdict='merged' then
    if base.state='merged' or destination.direction<>base.direction or public.s7_disputed(destination.canonical_work_id,proposal.id) then
      raise exception 'INVALID_MERGE_TARGET';
    end if;
    update public.contributions set state='merged',merged_into=destination.increment_id,reason=p_reason,revision=revision+1
      where increment_id=base.increment_id;
  end if;
  if p_verdict<>'suspended' then
    update public.contribution_reviews set closed_at=clock_timestamp() where id=proposal.id;
    if p_verdict<>'dismissed' then changes:=public.s7_recompute(affected,p_reason); end if;
  end if;
  insert into public.contribution_review_actions(case_id,actor_id,verdict,reason,merge_target_id,standing_changes)
    values(p_id,p_actor,p_verdict,p_reason,destination.increment_id,changes);
  if p_event='decision_with_reports' then
    insert into public.contribution_review_actions(case_id,actor_id,verdict,reason,merge_target_id)
      select id,p_actor,p_verdict,p_reason,destination.increment_id from unnest(related_ids) ids(id);
    return jsonb_build_object('id',p_id,'state',p_verdict,'relatedClosed',cardinality(related_ids));
  end if;
  return jsonb_build_object('id',p_id,'state',p_verdict);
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
  recorded_evidence uuid;
  operation_name text;
begin
  if p_verdict not in ('approved','dismissed') or p_verdict is null then raise exception 'INVALID_DECISION'; end if;
  select operation into strict operation_name from public.editorial_cases where id=p_case;
  if operation_name in ('feature','takedown') then perform public.s7_lock(); end if;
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
  if not found or public.s7_editorial_conflicted(p_reviewer,array(
    select w.owner_id union select c.requester_id
    union select v.author_id from public.work_parts p join public.content_versions v on v.id=p.sentence_version_id
      where p.container_version_id=c.version_id
    union select wish_creator
    union select reporter
  )) then return c.state; end if;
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
        values(w.id,'featured',c.id,c.version_id,p_reviewer,c.id,c.reason) returning id into recorded_evidence;
    elsif c.operation='takedown' then
      update public.works set state='moderated',revision=revision+1 where id=w.id;
      update public.rank_evidence set status='withdrawn' where canonical_work_id=w.id and source_kind='featured' and status='accepted';
    end if;
  end if;
  update public.editorial_cases set state=p_verdict,reviewer_id=p_reviewer where id=c.id;
  if recorded_evidence is not null then
    perform public.apply_s7_contribution('history',recorded_evidence);
  elsif c.operation='takedown' and p_verdict='approved' then
    perform public.apply_s7_contribution('editorial_takedown',c.id);
  end if;
  return p_verdict;
end;
$$;

create function public.resolve_s2_editorial(p_actor uuid,p_case uuid,p_verdict text,p_reason text,
  p_merge_target uuid,p_sources_verified boolean,p_close_related_reports boolean) returns jsonb
language sql set search_path=pg_catalog,public as $$
  select public.apply_s7_contribution(case when p_close_related_reports then 'decision_with_reports' else 'decision' end,
    p_case,p_actor,p_verdict,p_reason,p_merge_target,p_sources_verified)
$$;

-- Reconcile already-withdrawn awards only where an actual independent
-- takedown ruling exists. Historical feature rows and IDs are retained.
do $reconcile$
declare case_id uuid;
begin
  for case_id in select c.id from public.editorial_cases c
    where c.operation='takedown' and c.state='approved' and exists (
      select 1 from public.rank_evidence r join public.contribution_evidence e on e.rank_evidence_id=r.id
      where r.canonical_work_id=c.work_id and r.source_kind='featured' and r.status='withdrawn' and e.state<>'withdrawn'
    ) order by c.id
  loop
    perform public.apply_s7_contribution('editorial_takedown',case_id);
  end loop;
end
$reconcile$;

do $permissions$
declare role_name text;
begin
  revoke all on function public.s7_editorial_conflicted(uuid,uuid[]),public.s7_settle_editorial_takedown(uuid),
    public.resolve_s2_editorial(uuid,uuid,text,text,uuid,boolean,boolean) from public;
  foreach role_name in array array['anon','authenticated'] loop
    if exists(select 1 from pg_roles where rolname=role_name) then
      execute format('revoke all on function public.s7_editorial_conflicted(uuid,uuid[]),public.s7_settle_editorial_takedown(uuid),
        public.resolve_s2_editorial(uuid,uuid,text,text,uuid,boolean,boolean) from %I',role_name);
    end if;
  end loop;
end
$permissions$;
