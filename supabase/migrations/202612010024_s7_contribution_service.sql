-- Contribution writes serialize before taking work and account locks. Content
-- edits still use their existing host locks and never enter rank settlement.
create function public.s7_lock() returns void language sql
set search_path=pg_catalog,public as $$ select pg_advisory_xact_lock(718401023) $$;

create function public.s7_level(p_points integer,p_works integer) returns integer
language sql immutable strict set search_path=pg_catalog,public as $$
  select coalesce(max(level),0) from (values
    (1,1,0),(2,5,0),(3,15,0),(4,40,1),(5,100,3),(6,220,8),
    (7,450,18),(8,900,35),(9,1800,65),(10,3600,120)
  ) levels(level,points,works) where points<=p_points and works<=p_works
$$;

create function public.s7_canonical(p_work uuid) returns uuid
language sql stable set search_path=pg_catalog,public as $$
  with recursive lineage(id,work_id,merged_into) as (
    select increment_id,canonical_work_id,merged_into from public.contributions where canonical_work_id=p_work
    union all
    select c.increment_id,c.canonical_work_id,c.merged_into from lineage l join public.contributions c on c.increment_id=l.merged_into
  ) select coalesce((select work_id from lineage where merged_into is null),p_work)
$$;

-- Resolve only a traceable, exact original. A container is never a proxy for a
-- particular author's increment. Ambiguous repost edges yield no match.
create function public.s7_original_version(p_version uuid) returns uuid
language sql stable set search_path=pg_catalog,public as $$
  with recursive lineage(id,next_id,path) as (
    select v.id,coalesce(v.source_version_id,(select min(e.to_version_id::text)::uuid from public.reference_edges e
      where v.content_kind='repost' and e.kind='repost' and e.from_version_id=v.id and e.state='active' having count(*)=1)),array[v.id]
    from public.content_versions v where v.id=p_version
    union all
    select v.id,coalesce(v.source_version_id,(select min(e.to_version_id::text)::uuid from public.reference_edges e
      where v.content_kind='repost' and e.kind='repost' and e.from_version_id=v.id and e.state='active' having count(*)=1)),l.path||v.id
    from lineage l join public.content_versions v on v.id=l.next_id where not v.id=any(l.path)
  ) select l.id from lineage l join public.s7_candidate_versions c on c.version_id=l.id where l.next_id is null
$$;

create function public.s7_candidate(p_version uuid) returns uuid
language plpgsql set search_path=pg_catalog,public as $$
declare
  candidate public.s7_candidate_versions%rowtype;
  item uuid;
begin
  select * into candidate from public.s7_candidate_versions where version_id=p_version;
  if not found then return null; end if;
  insert into public.contributions(canonical_work_id,contributor_id,evidence_version_id,direction,reason)
    values(candidate.work_id,candidate.author_id,candidate.version_id,candidate.direction,
      case when candidate.complete then 'QUALIFICATION_PENDING' else 'HISTORICAL_EVIDENCE_INCOMPLETE' end)
    on conflict(canonical_work_id) do nothing returning increment_id into item;
  return coalesce(item,(select increment_id from public.contributions where canonical_work_id=candidate.work_id));
end;
$$;

create function public.s7_disputed(p_work uuid,p_except uuid default null) returns boolean
language sql stable set search_path=pg_catalog,public as $$
  select exists(select 1 from public.contribution_reviews r
    where r.kind<>'qualification' and r.closed_at is null and r.id is distinct from p_except
    and public.s7_canonical(r.work_id)=public.s7_canonical(p_work))
$$;

create function public.s7_lock_scope(p_works uuid[]) returns uuid[]
language plpgsql set search_path=pg_catalog,public as $$
declare scope uuid[];
begin
  select array_agg(distinct work_id) into scope from (
    select unnest(p_works) as work_id
    union select e.canonical_work_id from public.contribution_evidence e where e.source_work_id=any(p_works)
    union select public.s7_canonical(e.canonical_work_id) from public.contribution_evidence e where e.source_work_id=any(p_works)
    union select public.s7_canonical(id) from unnest(p_works) ids(id)
  ) affected where work_id is not null;
  perform 1 from public.works where id=any(scope) order by id for no key update;
  perform 1 from public.accounts where id in (select owner_id from public.works where id=any(scope))
    order by id for no key update;
  return scope;
end;
$$;

create function public.s7_recompute(p_works uuid[],p_reason text) returns jsonb
language plpgsql set search_path=pg_catalog,public as $$
declare
  target uuid;
  author uuid;
  qualifies boolean;
  entry public.contributions%rowtype;
  prior public.contribution_standings%rowtype;
  base integer;
  reps integer;
  next_level integer;
  changes jsonb:='[]';
begin
  for target in select distinct id from unnest(p_works || array(select public.s7_canonical(id) from unnest(p_works) ids(id))) ids(id) loop
    select * into entry from public.contributions where canonical_work_id=target;
    if not found then continue; end if;
    qualifies:=false;
    if entry.state not in ('withdrawn','merged') then
      with recursive family(increment_id,work_id) as (
        select entry.increment_id,target
        union all select c.increment_id,c.canonical_work_id from family f join public.contributions c on c.merged_into=f.increment_id
      )
      select exists(select 1 from family f join public.contribution_evidence e on e.canonical_work_id=f.work_id and e.state='counted'
        where e.source_kind='featured' or exists(select 1 from public.contributions s
          where s.canonical_work_id=e.source_work_id and s.state='counted' and s.contributor_id<>entry.contributor_id))
        into qualifies;
    end if;
    if qualifies then
      insert into public.representative_works(canonical_work_id,contributor_id,state,reason)
        values(target,entry.contributor_id,'counted',p_reason)
        on conflict(canonical_work_id) do update set state='counted',reason=excluded.reason,revision=representative_works.revision+1
        where representative_works.state<>'counted';
    else
      update public.representative_works set state=case when entry.state='merged' then 'merged' else 'withdrawn' end,
        reason=p_reason,revision=revision+1 where canonical_work_id=target and state='counted';
    end if;
  end loop;
  for author in select distinct owner_id from public.works where id=any(p_works) loop
    select coalesce(sum(base_points),0)::int into base from public.contributions where contributor_id=author and state='counted';
    select count(*)::int into reps from public.representative_works where contributor_id=author and state='counted';
    select * into prior from public.contribution_standings where account_id=author;
    base:=base+5*reps;
    next_level:=public.s7_level(base,reps);
    if (coalesce(prior.points,0),coalesce(prior.representatives,0),coalesce(prior.level,0)) is distinct from (base,reps,next_level) then
      changes:=changes || jsonb_build_object('accountId',author,'previousPoints',coalesce(prior.points,0),'points',base,
        'previousRepresentatives',coalesce(prior.representatives,0),'representatives',reps,
        'previousLevel',coalesce(prior.level,0),'level',next_level);
      insert into public.contribution_standings values(author,base,reps,next_level)
        on conflict(account_id) do update set points=excluded.points,representatives=excluded.representatives,level=excluded.level;
    end if;
  end loop;
  return changes;
end;
$$;

create function public.s7_can_review(p_actor uuid,p_case uuid,p_independent boolean,p_extra_author uuid default null)
returns boolean language sql stable set search_path=pg_catalog,public as $$
  select exists (
    select 1 from public.contribution_reviews r
    where r.id=p_case and (
      (p_independent and exists(select 1 from public.editorial_reviewers where account_id=p_actor and available))
      or (not p_independent and exists(select 1 from public.contribution_editors where account_id=p_actor and available))
    ) and (not p_independent or r.requested_by<>p_actor)
    and not exists(select 1 from (
      select w.owner_id as id from public.works w where w.id in (r.work_id,public.s7_canonical(r.work_id))
      union select v.author_id from public.content_versions v where v.id=r.version_id
      union select v.author_id from public.reference_edges e join public.content_versions v on v.id=e.to_version_id
        where e.from_version_id=r.version_id and e.state='active' and e.kind<>'repost'
      union select r.requested_by where p_independent
      union select p_extra_author
    ) involved where involved.id=p_actor or exists(select 1 from public.editorial_conflicts c
      where (c.reviewer_id=p_actor and c.author_id=involved.id) or (c.author_id=p_actor and c.reviewer_id=involved.id)))
  )
$$;

create function public.s7_accept_version(p_version uuid,p_actor uuid,p_reason text,p_verified boolean)
returns uuid language plpgsql set search_path=pg_catalog,public as $$
declare
  candidate public.s7_candidate_versions%rowtype;
  item uuid;
  existing text;
begin
  select * into candidate from public.s7_candidate_versions where version_id=p_version;
  if not found or not candidate.complete then raise exception 'EVIDENCE_INCOMPLETE'; end if;
  item:=public.s7_candidate(p_version);
  select state into existing from public.contributions where increment_id=item;
  if existing in ('merged','withdrawn') then raise exception 'INDEPENDENT_REVIEW_REQUIRED'; end if;
  if candidate.fact_pending then
    if not coalesce(p_verified,false) then raise exception 'FACT_SOURCES_UNVERIFIED'; end if;
    update public.works w set current_version_id=p_version,state='published',revision=w.revision+1,
      published_at=coalesce(w.published_at,clock_timestamp())
      from public.local_fact_editions f,public.use_objects u,public.sentence_grants g
      where w.id=candidate.work_id and f.version_id=p_version and w.revision=f.expected_work_revision
      and w.state in ('private','published') and u.host_work_id=w.id
      and g.use_object_id=u.id and g.sentence_version_id=p_version and g.purpose='display' and g.state='granted';
    if not found then raise exception 'VERSION_CHANGED'; end if;
    update public.local_fact_editions set approved_by=p_actor,approved_at=clock_timestamp() where version_id=p_version;
  end if;
  update public.contributions set evidence_version_id=p_version,state='counted',reason=p_reason,revision=revision+1,
    qualified_at=clock_timestamp() where increment_id=item and state='pending';
  return item;
end;
$$;

-- The single settlement entry for the legacy feature writer, historical
-- import and both kinds of S7 decisions. Drafts and registrations award nothing.
create function public.apply_s7_contribution(p_event text,p_id uuid,p_actor uuid default null,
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
  changes jsonb:='[]';
begin
  perform public.s7_lock();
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

  if p_event<>'decision' or p_reason is null or length(btrim(p_reason)) not between 1 and 1500 then
    raise exception 'INVALID_DECISION';
  end if;
  select * into strict proposal from public.contribution_reviews where id=p_id for update;
  independent:=proposal.kind<>'qualification';
  if p_verdict is null or p_verdict not in ('approved','dismissed','suspended','merged','revoked','restored') or
    (p_verdict='approved' and proposal.kind<>'qualification') or
    (p_verdict in ('suspended','revoked','restored','merged') and not independent) then raise exception 'INVALID_DECISION'; end if;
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
  select * into evidence from public.contribution_evidence where id=proposal.evidence_id;
  select * into base from public.contributions where increment_id=proposal.contribution_id;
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
          insert into public.editorial_decisions(id,editor_id,operation,intent_key,work_id,version_id,reason)
            values(evidence.source_id,p_actor,'feature',evidence.source_id,evidence.source_work_id,evidence.source_version_id,p_reason)
            on conflict(work_id,version_id,operation) do nothing;
          if not found then raise exception 'ALREADY_DECIDED'; end if;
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
  return jsonb_build_object('id',p_id,'state',p_verdict);
end;
$$;

-- New case arguments deliberately require a reason. The existing three-argument
-- resolver and its result for old cases are kept.
create function public.resolve_s2_editorial(p_actor uuid,p_case uuid,p_verdict text,p_reason text,
  p_merge_target uuid,p_sources_verified boolean) returns jsonb
language sql set search_path=pg_catalog,public as $$
  select public.apply_s7_contribution('decision',p_case,p_actor,p_verdict,p_reason,p_merge_target,p_sources_verified)
$$;

create function public.s7_audit() returns table(category text, items bigint)
language sql stable set search_path=pg_catalog,public as $$
  with candidates as (select distinct on(work_id) * from public.s7_candidate_versions order by work_id,seq desc)
  select 'candidate_'||d.direction,count(c.work_id) from (values ('fiction'),('kitchen'),('local')) d(direction)
    left join candidates c using(direction) group by d.direction
  union all select 'candidate_incomplete',count(*) from candidates where not complete
  union all select 'candidate_awaiting_qualification',count(*) from candidates c
    left join public.contributions l on l.canonical_work_id=c.work_id where l.increment_id is null or l.state='pending'
  union all select 'unlinked_legacy_'||kind,count(e.id) from (values ('featured'),('remake'),('sourced_addition')) kinds(kind)
    left join public.rank_evidence e on e.source_kind=kind
      and not exists(select 1 from public.contribution_evidence ce where ce.rank_evidence_id=e.id)
    group by kind
  union all select 'legacy_feature_missing_decision',count(*) from public.rank_evidence e
    where e.source_kind='featured' and not exists(select 1 from public.editorial_decisions d
      where d.id=e.source_id and d.id=e.review_id and d.work_id=e.canonical_work_id and d.version_id=e.source_version_id
      and d.editor_id=e.actor_id and d.operation='feature')
  union all select 'reproduction_candidates',count(*) from public.kitchen_reproduction_evidence
    where state='active' and different_author
  union all select 'evidence_pending',count(*) from public.contribution_evidence where state='pending'
  union all select 'independent_cases_pending',count(*) from public.contribution_reviews where closed_at is null and kind<>'qualification'
$$;

-- Preserve existing work and wish cases, IDs and access rules. A formal
-- feature now also enters the same contribution settlement.
create or replace function public.resolve_s2_editorial(p_reviewer uuid,p_case uuid,p_verdict text)
returns text language plpgsql security invoker set search_path=pg_catalog,public as $$
declare
  c public.editorial_cases%rowtype;
  w public.works%rowtype;
  reported_wish uuid;
  wish_creator uuid;
  reporter uuid;
  recorded_evidence uuid;
begin
  if p_verdict not in ('approved','dismissed') or p_verdict is null then raise exception 'INVALID_DECISION'; end if;
  select * into strict c from public.editorial_cases where id=p_case for update;
  if c.state<>'pending_independent_review' then
    if c.reviewer_id<>p_reviewer or c.state<>p_verdict then raise exception 'ALREADY_DECIDED'; end if;
    return c.state;
  end if;
  if c.operation='feature' then perform public.s7_lock(); end if;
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
        values(w.id,'featured',c.id,c.version_id,p_reviewer,c.id,c.reason) returning id into recorded_evidence;
    elsif c.operation='takedown' then
      update public.works set state='moderated',revision=revision+1 where id=w.id;
      update public.rank_evidence set status='withdrawn' where canonical_work_id=w.id and source_kind='featured' and status='accepted';
    end if;
  end if;
  update public.editorial_cases set state=p_verdict,reviewer_id=p_reviewer where id=c.id;
  if recorded_evidence is not null then perform public.apply_s7_contribution('history',recorded_evidence); end if;
  return p_verdict;
end;
$$;

create function public.s7_backfill_batch(p_limit integer default 100)
returns table(candidates integer,evidence integer)
language plpgsql set search_path=pg_catalog,public as $$
declare item uuid;
begin
  perform public.s7_lock();
  candidates:=0;
  evidence:=0;
  for item in select distinct on (v.work_id) v.version_id from public.s7_candidate_versions v
    where not exists(select 1 from public.contributions c where c.canonical_work_id=v.work_id)
    order by v.work_id,v.seq desc limit p_limit loop
    perform public.s7_candidate(item);
    candidates:=candidates+1;
  end loop;
  for item in select e.id from public.rank_evidence e
    where not exists(select 1 from public.contribution_evidence c where c.rank_evidence_id=e.id)
    order by e.id limit p_limit loop
    perform public.apply_s7_contribution('history',item);
    evidence:=evidence+1;
  end loop;
  return next;
end;
$$;

do $permissions$
declare signature text;
declare role_name text;
begin
  for signature in select format('public.%I(%s)',p.proname,pg_get_function_identity_arguments(p.oid))
    from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='public'
    and (left(p.proname,3)='s7_' or p.proname='apply_s7_contribution'
      or (p.proname='resolve_s2_editorial' and p.pronargs=6))
  loop
    execute 'revoke all on function '||signature||' from public';
    foreach role_name in array array['anon','authenticated'] loop
      if exists(select 1 from pg_roles where rolname=role_name) then
        execute format('revoke all on function %s from %I',signature,role_name);
      end if;
    end loop;
  end loop;
end
$permissions$;
