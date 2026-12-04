alter table public.contribution_reviews
  drop constraint contribution_reviews_kind_check,
  add constraint contribution_reviews_kind_check check(kind in ('qualification','report','appeal','editorial_takedown','work_report')),
  add check(kind<>'work_report' or (contribution_id is null and evidence_id is null)),
  drop column ledger_kind,
  add column ledger_kind text generated always as (
    case when kind='work_report' then 'work' when evidence_id is not null then 'evidence'
      when contribution_id is not null then 'base' else 'representative' end
  ) stored;

create unique index contribution_one_open_dispute_per_reporter
  on public.contribution_reviews(requested_by,ledger_kind,ledger_item_id)
  where kind in ('report','appeal','work_report') and closed_at is null;
create index contribution_open_reports_by_item
  on public.contribution_reviews(ledger_kind,ledger_item_id)
  where kind in ('report','work_report') and closed_at is null;
drop index public.contribution_daily_disputes;
create index contribution_daily_disputes
  on public.contribution_reviews(requested_by,created_at) where kind in ('report','appeal','work_report');

alter table public.contribution_review_actions
  drop constraint contribution_review_actions_verdict_check,
  add constraint contribution_review_actions_verdict_check check(verdict in ('approved','dismissed','suspended','revoked','restored','merged','closed')),
  add column target_ledger text check(target_ledger in ('base','representative','evidence')),
  add column target_id uuid,
  add check((target_ledger is null)=(target_id is null));
create index contribution_review_actions_target
  on public.contribution_review_actions(target_ledger,target_id,created_at desc) where target_id is not null;

alter table public.representative_works
  drop constraint representative_works_state_check,
  add constraint representative_works_state_check check(state in ('pending','counted','withdrawn','merged'));

create or replace function public.s7_disputed(p_work uuid,p_except uuid default null) returns boolean
language sql stable set search_path=pg_catalog,public as $$
  select exists(select 1 from public.contribution_reviews r
    where r.kind<>'qualification' and r.closed_at is null and r.id is distinct from p_except
      and (public.s7_canonical(r.work_id)=public.s7_canonical(p_work) or (r.kind='work_report' and exists (
        select 1 from public.contribution_evidence e where e.source_work_id=r.work_id and e.state in ('counted','pending')
          and public.s7_canonical(e.canonical_work_id)=public.s7_canonical(p_work)
      ))))
$$;

create or replace function public.s7_recompute(p_works uuid[],p_reason text) returns jsonb
language plpgsql set search_path=pg_catalog,public as $$
declare
  target uuid;
  author uuid;
  qualifies boolean;
  award_state text;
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
      award_state:=case when entry.state='counted' then 'counted' else 'pending' end;
      insert into public.representative_works(canonical_work_id,contributor_id,state,reason)
        values(target,entry.contributor_id,award_state,case when award_state='pending' then 'AWAITING_BASE_QUALIFICATION' else p_reason end)
        on conflict(canonical_work_id) do update set state=excluded.state,reason=excluded.reason,revision=representative_works.revision+1
        where representative_works.state<>excluded.state;
    else
      update public.representative_works set state=case when entry.state='merged' then 'merged' else 'withdrawn' end,
        reason=p_reason,revision=revision+1 where canonical_work_id=target and state in ('counted','pending');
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

-- A work case has one request and one closure. Only its reviewed items and
-- their individual rulings are attached to it, without opening more cases.
create function public.s7_work_review_items(p_actor uuid,p_case uuid)
returns table(ledger text,item_id uuid,work_id uuid,version_id uuid,state text,source_kind text,reason text)
language sql stable set search_path=pg_catalog,public as $$
  with recursive scope as (
    select r.work_id,public.s7_canonical(r.work_id) as root
    from public.contribution_reviews r where r.id=p_case and r.kind='work_report' and r.closed_at is null
      and public.s7_can_review(p_actor,r.id,true)
  ), family as (
    select c.increment_id,c.canonical_work_id as work_id from scope s join public.contributions c on c.canonical_work_id=s.root
    union all select c.increment_id,c.canonical_work_id from family f join public.contributions c on c.merged_into=f.increment_id
  ), items as (
    select 'base'::text as ledger,b.increment_id as item_id,b.canonical_work_id as work_id,
      b.evidence_version_id as version_id,b.state,null::text as source_kind,b.reason
      from scope s join public.contributions b on b.canonical_work_id=s.work_id
    union all
    select 'representative',r.canonical_work_id,r.canonical_work_id,b.evidence_version_id,r.state,null,r.reason
      from scope s join public.representative_works r on r.canonical_work_id=s.root
      join public.contributions b using(canonical_work_id)
    union all
    select 'evidence',e.id,public.s7_canonical(e.canonical_work_id),e.source_version_id,e.state,e.source_kind,e.reason
      from scope s join public.contribution_evidence e on e.source_work_id=s.work_id or e.canonical_work_id in (select work_id from family)
  )
  select i.* from items i join public.works w on w.id=i.work_id join public.content_versions v on v.id=i.version_id
  where not public.s7_editorial_conflicted(p_actor,array(
    select w.owner_id union select v.author_id
    union select proof.author_id from public.contribution_evidence e
      join public.content_versions proof on proof.id=e.source_version_id
      where i.ledger='representative' and e.state='counted' and e.canonical_work_id in (select work_id from family)
  ))
$$;

create function public.s7_merge_destination(p_target uuid) returns public.contributions
language sql stable set search_path=pg_catalog,public as $$
  select c.* from public.contributions c where c.increment_id=p_target or c.canonical_work_id=(
    select v.work_id from public.content_versions v where v.id=public.s7_original_version(p_target)
  ) order by (c.increment_id=p_target) desc limit 1
$$;

-- The item state transitions are shared by direct disputes and work cases.
create function public.s7_apply_item_verdict(p_case uuid,p_work uuid,p_source_work uuid,p_verdict text,p_reason text,
  p_base public.contributions,p_evidence public.contribution_evidence,p_destination public.contributions)
returns void language plpgsql set search_path=pg_catalog,public as $$
begin
  if p_verdict='revoked' then
    if p_evidence.id is not null then
      update public.contribution_evidence set state='withdrawn',reason=p_reason where id=p_evidence.id;
    elsif p_base.increment_id is not null then
      update public.contributions set state='withdrawn',reason=p_reason,revision=revision+1
        where increment_id=p_base.increment_id and state<>'merged';
    else
      update public.contribution_evidence set state='withdrawn',reason=p_reason
        where state='counted' and public.s7_canonical(canonical_work_id)=public.s7_canonical(p_work);
    end if;
  elsif p_verdict='restored' then
    if public.s7_disputed(p_work,p_case) or public.s7_disputed(p_source_work,p_case) then raise exception 'RANK_DISPUTED'; end if;
    if p_evidence.id is not null and p_evidence.qualified_at is not null and p_evidence.state='withdrawn' then
      if exists(select 1 from public.rank_evidence where id=p_evidence.rank_evidence_id and status='withdrawn') then
        raise exception 'FEATURE_WITHDRAWN';
      end if;
      update public.contribution_evidence set state='counted',reason=p_reason where id=p_evidence.id;
    elsif p_base.increment_id is not null and p_base.qualified_at is not null and p_base.state='withdrawn' then
      update public.contributions set state='counted',reason=p_reason,revision=revision+1 where increment_id=p_base.increment_id;
    else raise exception 'INVALID_DECISION'; end if;
  elsif p_verdict='merged' then
    if p_base.state='merged' or p_destination.direction<>p_base.direction or public.s7_disputed(p_destination.canonical_work_id,p_case) then
      raise exception 'INVALID_MERGE_TARGET';
    end if;
    update public.contributions set state='merged',merged_into=p_destination.increment_id,reason=p_reason,revision=revision+1
      where increment_id=p_base.increment_id;
  end if;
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
  if p_verdict is null or p_verdict not in ('approved','dismissed','suspended','merged','revoked','restored','closed') or
    (p_verdict='approved' and proposal.kind<>'qualification') or
    (p_verdict in ('suspended','revoked','restored','merged') and proposal.kind='qualification') or
    (proposal.kind='work_report' and p_verdict not in ('closed','dismissed','suspended')) or
    (p_verdict='closed' and proposal.kind<>'work_report') or
    (p_event='decision_with_reports' and (proposal.kind not in ('report','work_report') or p_verdict='suspended')) then
      raise exception 'INVALID_DECISION';
  end if;
  if p_verdict='merged' then
    destination:=public.s7_merge_destination(p_merge_target);
    if destination.increment_id is null or proposal.contribution_id is null or destination.increment_id=proposal.contribution_id
      or destination.state<>'counted' then raise exception 'INVALID_MERGE_TARGET'; end if;
  elsif p_merge_target is not null then raise exception 'INVALID_DECISION'; end if;
  lock table public.editorial_conflicts in share mode;
  if independent then perform 1 from public.editorial_reviewers where account_id=p_actor for share;
  else perform 1 from public.contribution_editors where account_id=p_actor for share; end if;
  if not public.s7_can_review(p_actor,p_id,independent,destination.contributor_id) then raise exception 'REVIEW_FORBIDDEN'; end if;
  if proposal.closed_at is not null then raise exception 'ALREADY_DECIDED'; end if;
  -- Closing the parent also releases the hold on its evidence. Recusal on
  -- that evidence must still apply when no individual item is selected.
  if proposal.kind='work_report' and p_verdict<>'suspended' and public.s7_editorial_conflicted(p_actor,array(
    select participant.id from public.contribution_evidence e
    join public.works w on w.id=public.s7_canonical(e.canonical_work_id)
    join public.content_versions v on v.id=e.source_version_id
    cross join lateral (values(w.owner_id),(v.author_id)) participant(id)
    where e.state in ('counted','pending') and (e.source_work_id=proposal.work_id or w.id=public.s7_canonical(proposal.work_id))
  )) then raise exception 'REVIEW_FORBIDDEN'; end if;
  select work_id into strict source_work from public.content_versions where id=proposal.version_id;
  affected:=public.s7_lock_scope(array[proposal.work_id,source_work,destination.canonical_work_id]);
  select * into base from public.contributions where increment_id=proposal.contribution_id;
  if p_event='decision_with_reports' then
    select array(select r.id from public.contribution_reviews r
      where r.kind=proposal.kind and r.closed_at is null and r.id<>proposal.id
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
  elsif p_verdict in ('revoked','restored','merged') then
    perform public.s7_apply_item_verdict(p_id,proposal.work_id,source_work,p_verdict,p_reason,base,evidence,destination);
  end if;
  if p_verdict<>'suspended' then
    update public.contribution_reviews set closed_at=clock_timestamp() where id=proposal.id;
    if p_verdict not in ('dismissed','closed') then changes:=public.s7_recompute(affected,p_reason); end if;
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

create function public.apply_s7_contribution(p_case uuid,p_actor uuid,p_ledger text,p_item uuid,
  p_verdict text,p_reason text,p_merge_target uuid) returns jsonb
language plpgsql set search_path=pg_catalog,public as $$
declare
  proposal public.contribution_reviews%rowtype;
  item record;
  base public.contributions%rowtype;
  evidence public.contribution_evidence%rowtype;
  destination public.contributions%rowtype;
  source_work uuid;
  affected uuid[];
  changes jsonb:='[]';
begin
  if p_verdict is null or p_verdict not in ('dismissed','revoked','restored','merged') or
    p_reason is null or length(btrim(p_reason)) not between 1 and 1500 or
    (p_verdict<>'merged' and p_merge_target is not null) then raise exception 'INVALID_DECISION'; end if;
  perform public.s7_lock();
  select * into strict proposal from public.contribution_reviews where id=p_case for update;
  if proposal.kind<>'work_report' then raise exception 'INVALID_DECISION'; end if;
  if p_verdict='merged' then
    destination:=public.s7_merge_destination(p_merge_target);
    if p_ledger<>'base' or destination.increment_id is null or destination.increment_id=p_item or destination.state<>'counted' then
      raise exception 'INVALID_MERGE_TARGET';
    end if;
  end if;
  lock table public.editorial_conflicts in share mode;
  perform 1 from public.editorial_reviewers where account_id=p_actor for share;
  if not public.s7_can_review(p_actor,p_case,true,destination.contributor_id) then raise exception 'REVIEW_FORBIDDEN'; end if;
  if proposal.closed_at is not null then raise exception 'ALREADY_DECIDED'; end if;
  select * into item from public.s7_work_review_items(p_actor,p_case) where ledger=p_ledger and item_id=p_item;
  if not found then raise exception 'REVIEW_FORBIDDEN'; end if;
  select work_id into strict source_work from public.content_versions where id=item.version_id;
  affected:=public.s7_lock_scope(array[item.work_id,source_work,destination.canonical_work_id]);
  if p_ledger='base' then select * into strict base from public.contributions where increment_id=p_item;
  elsif p_ledger='evidence' then select * into strict evidence from public.contribution_evidence where id=p_item; end if;
  if p_verdict<>'dismissed' then
    perform public.s7_apply_item_verdict(p_case,item.work_id,source_work,p_verdict,p_reason,base,evidence,destination);
    changes:=public.s7_recompute(affected,p_reason);
  end if;
  insert into public.contribution_review_actions(case_id,actor_id,verdict,reason,merge_target_id,standing_changes,target_ledger,target_id)
    values(p_case,p_actor,p_verdict,p_reason,destination.increment_id,changes,p_ledger,p_item);
  return jsonb_build_object('id',p_case,'state',p_verdict);
end;
$$;

-- Earlier awards based only on related evidence were premature. Put them in
-- the newly explicit waiting state while retaining all underlying evidence.
do $reconcile$
declare affected uuid[];
begin
  perform public.s7_lock();
  select array_agg(r.canonical_work_id) into affected from public.representative_works r
    join public.contributions c using(canonical_work_id) where r.state='counted' and c.state='pending';
  if affected is not null then
    perform public.s7_recompute(public.s7_lock_scope(affected),'AWAITING_BASE_QUALIFICATION');
  end if;
end
$reconcile$;

do $permissions$
declare role_name text;
begin
  revoke all on function public.s7_work_review_items(uuid,uuid),public.s7_merge_destination(uuid),
    public.s7_apply_item_verdict(uuid,uuid,uuid,text,text,public.contributions,public.contribution_evidence,public.contributions),
    public.apply_s7_contribution(uuid,uuid,text,uuid,text,text,uuid) from public;
  foreach role_name in array array['anon','authenticated'] loop
    if exists(select 1 from pg_roles where rolname=role_name) then
      execute format('revoke all on function public.s7_work_review_items(uuid,uuid),public.s7_merge_destination(uuid),
        public.s7_apply_item_verdict(uuid,uuid,uuid,text,text,public.contributions,public.contribution_evidence,public.contributions),
        public.apply_s7_contribution(uuid,uuid,text,uuid,text,text,uuid) from %I',role_name);
    end if;
  end loop;
end
$permissions$;
