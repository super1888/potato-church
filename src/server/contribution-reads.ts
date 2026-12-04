import {pool,validId} from './db';
import {rankRoles} from './contributions';
import {getWork,type Locale,WorkError} from './works';
import type {LocalFact} from './local-facts';
import type {PersonalRecipe} from './recipe';

const tiers=[
  [0,0,'待首项','Awaiting first contribution'],
  [1,0,'沾泥路人','Muddy Passerby'],[5,0,'识皮学徒','Peel Apprentice'],[15,0,'寻芽观测员','Sprout Observer'],
  [40,1,'播种传声人','Seed Messenger'],[100,3,'执铲证道人','Spade Keeper'],[220,8,'守锅陪审员','Pot Juror'],
  [450,18,'拓土寻味使','Field Taster'],[900,35,'司薯主祭','Potato Steward'],[1800,65,'泥土先知','Soil Seer'],
  [3600,120,'真理块茎','Tuber of Truth'],
] as const;

type Standing={points:number;representatives:number;level:number};
export function contributionTitle(level:number,locale:Locale) {
  return tiers[level][locale==='en'?3:2];
}
export function describeStanding(standing:Standing) {
  const target=tiers[standing.level+1];
  return {...standing,canApply:standing.level>=8,next:target?{level:standing.level+1,
    points:Math.max(0,target[0]-standing.points),representatives:Math.max(0,target[1]-standing.representatives)}:null};
}

type ProfileFields={nickname:string|null;taste:string|null;level:number};
export async function readPublicProfile(id:string,locale:Locale) {
  if(!validId(id)) return null;
  const db=pool();
  const {rows:[profile]}=await db.query<ProfileFields>(`select a.nickname,a.taste,coalesce(s.level,0) as level
    from public.accounts a left join public.contribution_standings s on s.account_id=a.id where a.id=$1`,[id]);
  if(!profile) return null;
  const {rows}=await db.query<{work_id:string}>(`select p.work_id from public.profile_works p join public.works w on w.id=p.work_id and w.owner_id=p.account_id
    where p.account_id=$1 and w.state='published' order by w.published_at desc,w.id limit 50`,[id]);
  const works=(await Promise.all(rows.map(row=>getWork(row.work_id,locale)))).flatMap(work=>work?
    [{id:work.id,title:work.conclusion,stampCode:work.stampCode}]:[]);
  return {nickname:profile.nickname,taste:profile.taste,title:contributionTitle(profile.level,locale),works};
}

type EvidenceLine={id:string;kind:string;state:string;reason:string;workId:string|null;versionId:string|null;author:string|null;title:string|null;
  disputed:boolean;reviewReason:string|null;reviewVerdict:string|null};
type BaseLine={id:string;workId:string;versionId:string;title:string|null;direction:string;points:number;state:string;reason:string;
  published:boolean;listed:boolean;disputed:boolean;mergedWorkId:string|null;reviewReason:string|null;reviewVerdict:string|null;
  sourceWorkId:string|null;sourceVersionId:string|null};
type RepresentativeLine={id:string;versionId:string|null;title:string|null;author:string|null;state:string;reason:string;disputed:boolean;
  reviewReason:string|null;reviewVerdict:string|null};

export async function readMyContributions(actor:string) {
  const db=await pool().connect();
  try {
    await db.query('begin isolation level repeatable read read only');
    const {rows:[standing]}=await db.query<Standing>('select points,representatives,level from public.contribution_standings where account_id=$1',[actor]);
    const {rows:base}=await db.query<BaseLine>(`select c.increment_id as id,c.canonical_work_id as "workId",v.id as "versionId",
      case when visibility.published or v.stamp_code='sourced_fact' and w.state='private'
        then coalesce(v.body->>'conclusion',v.body->>'text',v.body#>>'{recipe,name}',v.body#>>'{fact,title}') end as title,
      c.direction,c.base_points as points,c.state,c.reason,visibility.published,
      p.work_id is not null as listed,public.s7_disputed(w.id) as disputed,canonical.canonical_work_id as "mergedWorkId",
      review.reason as "reviewReason",review.verdict as "reviewVerdict",origin.work_id as "sourceWorkId",origin.id as "sourceVersionId"
      from public.contributions c join public.content_versions v on v.id=c.evidence_version_id join public.works w on w.id=c.canonical_work_id
      join public.use_objects u on u.host_work_id=w.id and u.kind='single'
      cross join lateral (select w.state='published' and (v.stamp_code<>'sourced_fact' or exists(
        select 1 from public.local_fact_editions f where f.version_id=v.id and f.approved_at is not null))
        and (select count(*) from public.sentence_grants g where g.use_object_id=u.id and g.purpose='display' and g.state='granted'
          and g.sentence_version_id in (w.current_version_id,v.id))=case when w.current_version_id=v.id then 1 else 2 end as published) visibility
      left join public.profile_works p on p.account_id=$1 and p.work_id=w.id
      left join public.contributions canonical on canonical.increment_id=c.merged_into
      left join lateral (
        select s.work_id,s.id from public.reference_edges e join public.content_versions s on s.id=e.to_version_id
        join public.works host on host.id=s.work_id and host.state='published'
        join public.use_objects uses on uses.host_work_id=host.id and uses.kind='single'
        join public.sentence_grants exact on exact.use_object_id=uses.id and exact.sentence_version_id=s.id
          and exact.purpose='display' and exact.state='granted'
        join public.sentence_grants current on current.use_object_id=uses.id and current.sentence_version_id=host.current_version_id
          and current.purpose='display' and current.state='granted'
        where e.from_version_id=v.id and e.state='active' and (s.stamp_code<>'sourced_fact' or exists (
          select 1 from public.local_fact_editions f where f.version_id=s.id and f.approved_at is not null))
        order by e.id limit 1
      ) origin on true
      left join lateral (
        select coalesce(a.reason,r.reason) as reason,coalesce(a.verdict,'pending') as verdict from public.contribution_reviews r
        left join public.contribution_review_actions a on a.case_id=r.id
          and (a.target_id is null or (a.target_ledger='base' and a.target_id=c.increment_id))
        where (r.contribution_id=c.increment_id or a.target_ledger='base') and r.kind<>'qualification' and r.coalesced_into is null
        order by (r.closed_at is null) desc,r.created_at desc,a.created_at desc limit 1
      ) review on true
      where c.contributor_id=$1 order by w.published_at desc nulls first,c.increment_id`,[actor]);
    const {rows:candidates}=await db.query<{workId:string;versionId:string;title:string;direction:string;factPending:boolean}>(`
      select v.work_id as "workId",v.id as "versionId",coalesce(v.body->>'conclusion',v.body->>'text',
        v.body#>>'{recipe,name}',v.body#>>'{fact,title}') as title,c.direction,c.fact_pending as "factPending"
      from public.s7_candidate_versions c join public.content_versions v on v.id=c.version_id
      join public.works w on w.id=v.work_id
      where c.author_id=$1 and w.state in ('private','published') and (c.fact_pending or
        (w.current_version_id=v.id and not exists(select 1 from public.contributions b where b.canonical_work_id=w.id)))
      order by v.seq desc,w.id`,[actor]);
    const {rows:representatives}=await db.query<RepresentativeLine>(`
      select r.canonical_work_id as id,case when visibility.visible then v.id end as "versionId",
        case when visibility.visible then coalesce(v.body->>'conclusion',v.body->>'text',v.body#>>'{recipe,name}',v.body#>>'{fact,title}') end as title,
        case when visibility.visible then v.credit end as author,r.state,r.reason,public.s7_disputed(w.id) as disputed,
        review.reason as "reviewReason",review.verdict as "reviewVerdict"
      from public.representative_works r join public.works w on w.id=r.canonical_work_id
      join public.contributions c on c.canonical_work_id=w.id join public.content_versions v on v.id=c.evidence_version_id
      join public.use_objects u on u.host_work_id=w.id
      cross join lateral (select w.state='published'
        and (select count(*) from public.sentence_grants g where g.use_object_id=u.id and g.purpose='display' and g.state='granted'
          and g.sentence_version_id in (w.current_version_id,v.id))=case when w.current_version_id=v.id then 1 else 2 end as visible) visibility
      left join lateral (
        select coalesce(a.reason,q.reason) as reason,coalesce(a.verdict,'pending') as verdict from public.contribution_reviews q
        left join public.contribution_review_actions a on a.case_id=q.id
          and (a.target_id is null or (a.target_ledger='representative' and a.target_id=w.id))
        where (q.work_id=w.id or a.target_ledger='representative') and q.kind<>'qualification' and q.coalesced_into is null
        order by (q.closed_at is null) desc,q.created_at desc,a.created_at desc limit 1
      ) review on true
      where r.contributor_id=$1 order by r.state,w.id`,[actor]);
    const {rows:evidence}=await db.query<EvidenceLine & {canonicalWorkId:string;normalizedWorkId:string}>(`
      select e.id,e.source_kind as kind,e.state,e.reason,e.canonical_work_id as "canonicalWorkId",
        public.s7_canonical(e.canonical_work_id) as "normalizedWorkId",
        case when visibility.visible then w.id end as "workId",case when visibility.visible then v.id end as "versionId",
        case when visibility.visible then v.credit end as author,
        case when visibility.visible then coalesce(v.body->>'conclusion',v.body->>'text',v.body#>>'{recipe,name}',v.body#>>'{fact,title}') end as title,
        exists(select 1 from public.contribution_reviews q where q.closed_at is null and
          ((q.evidence_id=e.id and q.kind<>'qualification') or (q.kind='work_report' and
            (q.work_id=e.source_work_id or public.s7_canonical(q.work_id)=origin.id)))) as disputed,
        review.reason as "reviewReason",review.verdict as "reviewVerdict"
      from public.contribution_evidence e join public.works origin on origin.id=public.s7_canonical(e.canonical_work_id)
      join public.works w on w.id=e.source_work_id join public.content_versions v on v.id=e.source_version_id
      join public.use_objects u on u.host_work_id=w.id
      left join public.local_fact_editions f on f.version_id=v.id
      cross join lateral (select w.state='published' and (v.stamp_code<>'sourced_fact' or v.is_ai or f.approved_at is not null)
        and exists(select 1 from public.sentence_grants where use_object_id=u.id and sentence_version_id=v.id and purpose='display' and state='granted')
        and exists(select 1 from public.sentence_grants where use_object_id=u.id and sentence_version_id=w.current_version_id
          and purpose='display' and state='granted') as visible) visibility
      left join lateral (
        select coalesce(a.reason,q.reason) as reason,coalesce(a.verdict,'pending') as verdict from public.contribution_reviews q
        left join public.contribution_review_actions a on a.case_id=q.id
          and (a.target_id is null or (a.target_ledger='evidence' and a.target_id=e.id))
        where (q.evidence_id=e.id or a.target_ledger='evidence') and q.kind<>'qualification' and q.coalesced_into is null
        order by (q.closed_at is null) desc,q.created_at desc,a.created_at desc limit 1
      ) review on true
      where origin.owner_id=$1 order by e.id`,[actor]);
    await db.query('commit');
    return {standing:describeStanding(standing??{points:0,representatives:0,level:0}),base,representatives,evidence,candidates};
  } catch(error) {
    await db.query('rollback').catch(()=>{});
    throw error;
  } finally {db.release();}
}

export async function saveProfile(actor:string,nickname:string,taste:string) {
  if(nickname.length>80||taste.length>160||[nickname,taste].some(value=>value.includes('\0'))) throw new WorkError(422,'INVALID_PROFILE');
  await pool().query(`insert into public.accounts(id,nickname,taste) values($1,$2,$3)
    on conflict(id) do update set nickname=excluded.nickname,taste=excluded.taste`,[actor,nickname.trim()||null,taste.trim()||null]);
}
export async function listProfileWork(actor:string,id:string,listed:boolean) {
  if(!validId(id)) throw new WorkError(404,'NOT_FOUND');
  if(!listed) {
    await pool().query('delete from public.profile_works where account_id=$1 and work_id=$2',[actor,id]);
    return;
  }
  const work=await getWork(id);
  if(!work||work.ownerId!==actor) throw new WorkError(404,'NOT_FOUND');
  await pool().query('insert into public.profile_works(account_id,work_id) values($1,$2) on conflict do nothing',[actor,id]);
}

export async function profileWorkOptions(actor:string,offset:number) {
  const {rows}=await pool().query<{id:string;title:string;listed:boolean}>(`select w.id,
    coalesce(v.body->>'conclusion',v.body->>'text',v.body#>>'{recipe,name}',v.body#>>'{fact,title}') as title,
    p.work_id is not null as listed
    from public.works w join public.use_objects u on u.host_work_id=w.id and u.kind='single'
    join public.content_versions v on v.id=w.current_version_id
    join public.sentence_grants g on g.use_object_id=u.id and g.sentence_version_id=v.id and g.purpose='display' and g.state='granted'
    left join public.local_fact_editions f on f.version_id=v.id
    left join public.profile_works p on p.account_id=$1 and p.work_id=w.id
    where w.owner_id=$1 and w.state='published' and v.author_id=$1
      and (v.stamp_code in ('fiction','personal_recipe') or (v.stamp_code='sourced_fact' and f.approved_at is not null))
    order by w.published_at desc,w.id limit 51 offset $2`,[actor,offset]);
  return rows;
}

export async function submitCuration(actor:string,key:string,proposal:string) {
  const text=proposal.trim();
  if(!validId(key)||!text||text.length>1500||text.includes('\0')) throw new WorkError(422,'INVALID_APPLICATION');
  const db=await pool().connect();
  try {
    await db.query('begin');
    await db.query('select 1 from public.accounts where id=$1 for no key update',[actor]);
    const previous=await db.query<{proposal:string}>('select proposal from public.curation_applications where account_id=$1 and intent_key=$2',[actor,key]);
    if(previous.rowCount) {
      if(previous.rows[0].proposal!==text) throw new WorkError(409,'INTENT_MISMATCH');
    } else {
      const eligible=await db.query('select 1 from public.contribution_standings where account_id=$1 and level>=8',[actor]);
      if(!eligible.rowCount) throw new WorkError(403,'CURATION_LEVEL_REQUIRED');
      await db.query('insert into public.curation_applications(account_id,intent_key,proposal) values($1,$2,$3)',[actor,key,text]);
    }
    await db.query('commit');
  } catch(error) {
    await db.query('rollback').catch(()=>{});
    throw error;
  } finally {db.release();}
}

export type WorkReviewItem={ledger:'base'|'representative'|'evidence';id:string;workId:string;versionId:string;
  sourceKind:string|null;state:string;title:string|null;credit:string;reason:string};
type CaseDetails={
  id:string;kind:string;workId:string;versionId:string;evidenceKind:string|null;target:'base'|'representative'|'evidence';
  reason:string;title:string|null;text:string|null;credit:string;fact:LocalFact|null;recipe:PersonalRecipe|null;holdReason:string|null;
  originalVersionId:string|null;originalText:string|null;referenceReason:string|null;
  workItems:WorkReviewItem[]|null;
};
export async function readReviewQueue(actor:string,id?:string) {
  const roles=await rankRoles(actor);
  if(!roles.editor&&!roles.reviewer) throw new WorkError(403,'REVIEW_FORBIDDEN');
  const {rows:cases}=await pool().query<CaseDetails>(`select r.id,r.kind,r.work_id as "workId",v.id as "versionId",e.source_kind as "evidenceKind",
    case when r.evidence_id is not null then 'evidence' when r.contribution_id is not null then 'base' else 'representative' end as target,
    r.reason,v.credit,coalesce(v.body->>'subject',v.body#>>'{fact,title}',v.body#>>'{recipe,name}') as title,
    coalesce(v.body->>'conclusion',v.body->>'text',v.body#>>'{fact,claim}') as text,
    v.body->'fact' as fact,v.body->'recipe' as recipe,hold.reason as "holdReason",
    original.id as "originalVersionId",coalesce(original.body->>'conclusion',original.body->>'text',original.body#>>'{fact,claim}',
      original.body#>>'{recipe,name}') as "originalText",edge.detail as "referenceReason",
    case when r.kind='work_report' then coalesce(items.targets,'[]') end as "workItems"
    from public.contribution_reviews r join public.content_versions v on v.id=r.version_id
    left join public.contribution_evidence e on e.id=r.evidence_id
    left join lateral (
      select edge.to_version_id,edge.detail from public.reference_edges edge
      where edge.id=e.reference_id or (e.id is null and edge.from_version_id=v.id and edge.kind in ('reply','comment','challenge','sourced_addition'))
      order by edge.id limit 1
    ) edge on true
    left join public.content_versions original on original.id=edge.to_version_id and original.author_kind='human'
    left join lateral (
      select reason from public.contribution_review_actions where case_id=r.id and verdict='suspended' order by created_at desc,id limit 1
    ) hold on true
    left join lateral (
      select jsonb_agg(jsonb_build_object('ledger',i.ledger,'id',i.item_id,'workId',proof.work_id,'versionId',proof.id,
        'state',i.state,'sourceKind',i.source_kind,'reason',i.reason,'credit',proof.credit,
        'title',coalesce(proof.body->>'conclusion',proof.body->>'text',proof.body#>>'{fact,title}',proof.body#>>'{recipe,name}'))
        order by i.ledger,i.item_id) as targets
      from public.s7_work_review_items($1,r.id) i join public.content_versions proof on proof.id=i.version_id
    ) items on r.kind='work_report'
    where r.closed_at is null and ($2::uuid is null or r.id=$2) and public.s7_can_review($1,r.id,r.kind<>'qualification')
    order by r.created_at,r.id limit 30`,[actor,id??null]);
  if(id&&!cases.length) throw new WorkError(404,'CASE_NOT_FOUND');
  const {rows:candidates}=roles.editor&&!id?await pool().query<{id:string;credit:string;title:string;factPending:boolean;kind:string}>(`
    select v.id,v.credit,coalesce(v.body->>'conclusion',v.body->>'text',v.body#>>'{recipe,name}',v.body#>>'{fact,title}') as title,
      c.fact_pending as "factPending",case
        when b.state='counted' or o.author_kind is distinct from 'human' or o.author_id=v.author_id then 'base'
        when e.kind='sourced_addition' then 'sourced_addition'
        when e.kind in ('reproduction','adaptation') then 'remake'
        else 'base' end as kind
    from public.s7_candidate_versions c join public.content_versions v on v.id=c.version_id join public.works w on w.id=v.work_id
    left join public.contributions b on b.canonical_work_id=v.work_id
    left join lateral(select kind,to_version_id from public.reference_edges where from_version_id=v.id and state='active'
      and kind in ('reproduction','adaptation','sourced_addition') order by id limit 1) e on true
    left join public.content_versions o on o.id=e.to_version_id
    where c.author_id<>$1 and (c.fact_pending or (w.state='published' and w.current_version_id=v.id and coalesce(b.state,'pending')='pending'))
    and not exists(select 1 from public.editorial_conflicts x where (x.reviewer_id=$1 and x.author_id=c.author_id)
      or (x.author_id=$1 and x.reviewer_id=c.author_id))
    order by c.fact_pending desc,w.published_at desc nulls first,v.id limit 30`,[actor]):{rows:[]};
  return {roles,cases,candidates};
}
