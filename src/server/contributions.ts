import {randomUUID} from 'node:crypto';
import type {PoolClient} from 'pg';
import {pool,validId} from './db';
import {runIntent} from './s2-intents';
import {WorkError} from './works';

type Body=Record<string,unknown>;
type Ledger='base'|'representative'|'evidence';
type EvidenceKind='base'|'featured'|'remake'|'sourced_addition';
const dailyDisputeLimit=10;

function fields(body:Body,allowed:string[]) {
  if(Object.keys(body).some(key=>!allowed.includes(key))) throw new WorkError(422,'UNKNOWN_FIELD');
}
function uuid(value:unknown) {
  if(typeof value!=='string'||!validId(value)) throw new WorkError(422,'INVALID_ID');
  return value.toLowerCase();
}
function reason(value:unknown) {
  if(typeof value!=='string'||!value.trim()||value.length>1500||value.includes('\0')) throw new WorkError(422,'INVALID_REASON');
  return value.trim();
}
function ledger(value:unknown):Ledger {
  if(value!=='base'&&value!=='representative'&&value!=='evidence') throw new WorkError(422,'INVALID_LEDGER');
  return value;
}

export async function lockContributions(db:PoolClient) {
  await db.query('select public.s7_lock()');
}

type Version={id:string;workId:string;authorId:string;direction:string;factPending:boolean};
async function evidenceVersion(db:PoolClient,id:string,aliases:boolean) {
  const {rows:[version]}=await db.query<Version>(`select version_id as id,work_id as "workId",author_id as "authorId",
    direction,fact_pending as "factPending" from public.s7_candidate_versions
    where version_id=case when $2 then public.s7_original_version($1) else $1 end`,[id,aliases]);
  if(!version) throw new WorkError(422,'INVALID_EVIDENCE_VERSION');
  return version;
}

type RegisteredEvidence={id:string;state:string};
async function stageEvidence(db:PoolClient,kind:Exclude<EvidenceKind,'base'>,version:Version,reference:unknown,why:string) {
  let origin=version;
  let referenceId:string|null=null;
  if(kind!=='featured') {
    const edgeId=reference===undefined?null:uuid(reference);
    const {rows}=await db.query<{id:string;versionId:string}>(`select id,to_version_id as "versionId" from public.reference_edges
      where from_version_id=$1 and state='active' and ($2::uuid is null or id=$2)
      and (case when $3='remake' then kind in ('reproduction','adaptation') else kind='sourced_addition' end) limit 2`,
      [version.id,edgeId,kind]);
    if(rows.length!==1) throw new WorkError(422,'SPECIFIC_REFERENCE_REQUIRED');
    origin=await evidenceVersion(db,rows[0].versionId,true);
    referenceId=rows[0].id;
    if(origin.authorId===version.authorId) throw new WorkError(422,'SELF_EVIDENCE');
    if(kind==='remake'&&version.direction!=='kitchen'||kind==='sourced_addition'&&
      (version.direction!=='local'||origin.direction!=='local')) throw new WorkError(422,'INVALID_EVIDENCE_KIND');
  } else if(reference!==undefined) throw new WorkError(422,'UNKNOWN_FIELD');

  const sourceId=kind==='featured'?null:version.workId;
  const {rows:[existing]}=await db.query<RegisteredEvidence & {sourceVersionId:string}>(`
    select id,state,source_version_id as "sourceVersionId" from public.contribution_evidence
    where canonical_work_id=$1 and source_kind=$2 and (source_id=$3 or
      ($3::uuid is null and source_version_id=$4 and source_id<>canonical_work_id))
    order by (state='counted') desc,id limit 1`,[origin.workId,kind,sourceId,version.id]);
  if(existing) {
    if(existing.sourceVersionId!==version.id&&existing.state==='pending') throw new WorkError(409,'EVIDENCE_VERSION_CHANGED');
    return {origin,evidence:existing};
  }

  // An older formal feature may predate backfill. Import its actual decision
  // first so issuing a proposal cannot duplicate it.
  if(kind==='featured') {
    const {rows:[legacy]}=await db.query<{id:string}>(`select e.id from public.rank_evidence e
      join public.editorial_decisions d on d.id=e.source_id and d.operation='feature'
      where e.canonical_work_id=$1 and e.source_kind='featured' and e.source_version_id=$2`,[origin.workId,version.id]);
    if(legacy) {
      await db.query("select public.apply_s7_contribution('history',$1)",[legacy.id]);
      const {rows:[evidence]}=await db.query<RegisteredEvidence>('select id,state from public.contribution_evidence where rank_evidence_id=$1',[legacy.id]);
      if(evidence) return {origin,evidence};
    }
  }

  await db.query('select public.s7_candidate($1)',[origin.id]);
  const {rows:[evidence]}=await db.query<RegisteredEvidence>(`insert into public.contribution_evidence
    (canonical_work_id,canonical_version_id,source_kind,source_id,source_work_id,source_version_id,reference_id,reason)
    values($1,$2,$3,$4,$5,$6,$7,$8) returning id,state`,
    [origin.workId,origin.id,kind,sourceId??randomUUID(),version.workId,version.id,referenceId,why]);
  return {origin,evidence};
}

export function registerRankEvidence(actor:string,key:string|null,body:Body) {
  return runIntent(actor,key,'rank_evidence',body,async db=>{
    fields(body,['kind','versionId','referenceId','reason']);
    const kind=body.kind;
    if(kind!=='base'&&kind!=='featured'&&kind!=='remake'&&kind!=='sourced_addition') throw new WorkError(422,'INVALID_EVIDENCE_KIND');
    const why=reason(body.reason);
    await lockContributions(db);
    if(!(await db.query('select 1 from public.contribution_editors where account_id=$1 and available for share',[actor])).rowCount)
      throw new WorkError(403,'CONTRIBUTION_EDITOR_REQUIRED');
    const version=await evidenceVersion(db,uuid(body.versionId),kind==='base'||kind==='featured');
    let workId=version.workId;
    let evidenceId:string|null=null;
    let contributionId:string|null=null;
    if(kind==='base') {
      if(body.referenceId!==undefined) throw new WorkError(422,'UNKNOWN_FIELD');
      const {rows:[item]}=await db.query<{id:string;state:string}>(`select c.increment_id as id,c.state from public.contributions c
        where c.canonical_work_id=$1`,[version.workId]);
      const id=item?.id??(await db.query<{id:string}>('select public.s7_candidate($1) as id',[version.id])).rows[0].id;
      if(item&&item.state!=='pending'&&!version.factPending) return {status:201,data:{id,state:item.state,workId}};
      contributionId=id;
    } else {
      const {origin,evidence}=await stageEvidence(db,kind,version,body.referenceId,why);
      workId=origin.workId;
      if(evidence.state!=='pending') return {status:201,data:{id:evidence.id,state:evidence.state,workId}};
      evidenceId=evidence.id;
    }
    const {rows:[previous]}=await db.query<{id:string}>(`select id from public.contribution_reviews where kind='qualification' and closed_at is null
      and work_id=$1 and version_id=$2 and contribution_id is not distinct from $3::uuid and evidence_id is not distinct from $4::uuid`,
      [workId,version.id,contributionId,evidenceId]);
    const review=previous??(await db.query<{id:string}>(`insert into public.contribution_reviews
      (kind,work_id,version_id,contribution_id,evidence_id,requested_by,reason) values('qualification',$1,$2,$3,$4,$5,$6)
      returning id`,[workId,version.id,contributionId,evidenceId,actor,why])).rows[0];
    return {status:201,data:{id:review.id,reviewId:review.id,state:'pending',workId}};
  });
}

const decisionStatuses:Record<string,number>={INVALID_DECISION:422,INVALID_MERGE_TARGET:422,REVIEW_FORBIDDEN:403,
  ALREADY_DECIDED:409,RANK_DISPUTED:409,EVIDENCE_INCOMPLETE:422,FACT_SOURCES_UNVERIFIED:422,
  INDEPENDENT_REVIEW_REQUIRED:409,FEATURE_WITHDRAWN:409,WORK_NOT_PUBLIC:409,VERSION_CHANGED:412};
export function decideContribution(actor:string,key:string|null,id:string,body:Body) {
  return runIntent(actor,key,'rank_decision',{id,body},async db=>{
    fields(body,['verdict','reason','mergeTargetId','sourcesVerified','closeRelatedReports']);
    if(typeof body.verdict!=='string'||(body.sourcesVerified!==undefined&&typeof body.sourcesVerified!=='boolean')||
       (body.closeRelatedReports!==undefined&&typeof body.closeRelatedReports!=='boolean'))
      throw new WorkError(422,'INVALID_DECISION');
    const args=[actor,uuid(id),body.verdict,reason(body.reason),
      body.mergeTargetId===undefined?null:uuid(body.mergeTargetId),body.sourcesVerified===true,body.closeRelatedReports===true];
    try {
      const {rows:[row]}=await db.query<{result:{id:string;state:string;relatedClosed?:number}}>(
        'select public.resolve_s2_editorial($1,$2,$3,$4,$5,$6,$7) as result',args);
      return {status:200,data:row.result};
    } catch(error) {
      if(error instanceof Error&&Object.hasOwn(decisionStatuses,error.message)) throw new WorkError(decisionStatuses[error.message],error.message);
      if((error as NodeJS.ErrnoException)?.code==='P0002') throw new WorkError(404,'CASE_NOT_FOUND');
      throw error;
    }
  });
}

type DisputeTarget={workId:string;versionId:string;ownerId:string;sourceAuthorId?:string;contributionId?:string;evidenceId?:string};
async function disputeTarget(db:PoolClient,kind:Ledger,id:string):Promise<DisputeTarget|undefined> {
  if(kind==='base') return (await db.query<DisputeTarget>(`select canonical_work_id as "workId",evidence_version_id as "versionId",
    contributor_id as "ownerId",increment_id as "contributionId" from public.contributions where increment_id=$1`,[id])).rows[0];
  if(kind==='representative') return (await db.query<DisputeTarget>(`select r.canonical_work_id as "workId",c.evidence_version_id as "versionId",
    r.contributor_id as "ownerId" from public.representative_works r join public.contributions c using(canonical_work_id)
    where r.canonical_work_id=$1`,[id])).rows[0];
  return (await db.query<DisputeTarget>(`select public.s7_canonical(e.canonical_work_id) as "workId",e.source_version_id as "versionId",
    w.owner_id as "ownerId",v.author_id as "sourceAuthorId",e.id as "evidenceId" from public.contribution_evidence e
    join public.works w on w.id=public.s7_canonical(e.canonical_work_id) join public.content_versions v on v.id=e.source_version_id
    where e.id=$1`,[id])).rows[0];
}
async function openDispute(db:PoolClient,actor:string,kind:'report'|'appeal',target:DisputeTarget,why:string) {
  // Callers hold the contribution transaction lock for the lookup, quota and insert.
  const ledgerKind=target.evidenceId?'evidence':target.contributionId?'base':'representative';
  const item=target.evidenceId??target.contributionId??target.workId;
  const {rows:[existing]}=await db.query<{id:string}>(`select id from public.contribution_reviews
    where requested_by=$1 and ledger_kind=$2 and ledger_item_id=$3 and kind in ('report','appeal') and closed_at is null`,
    [actor,ledgerKind,item]);
  if(existing) return existing.id;
  const {rows:[result]}=await db.query<{id:string|null;resetAt:Date}>(`with day as (
    select (statement_timestamp() at time zone 'UTC')::date as utc_day
  ), opened as (
    insert into public.contribution_reviews(kind,work_id,version_id,contribution_id,evidence_id,requested_by,reason,created_at)
    select $1,$2,$3,$4,$5,$6,$7,statement_timestamp() from day where (
      select count(*) from public.contribution_reviews r where r.requested_by=$6 and r.kind in ('report','appeal')
        and r.created_at>=(day.utc_day::timestamp at time zone 'UTC')
        and r.created_at<((day.utc_day+1)::timestamp at time zone 'UTC')
    )<$8 returning id
  ) select opened.id,((day.utc_day+1)::timestamp at time zone 'UTC') as "resetAt" from day left join opened on true`,
    [kind,target.workId,target.versionId,target.contributionId??null,target.evidenceId??null,actor,why,dailyDisputeLimit]);
  if(!result.id) throw new WorkError(429,'CONTRIBUTION_DISPUTE_LIMIT',undefined,result.resetAt);
  return result.id;
}

export function appealContribution(actor:string,key:string|null,id:string,body:Body) {
  return runIntent(actor,key,'rank_appeal',{id,body},async db=>{
    fields(body,['ledger','reason']);
    await lockContributions(db);
    const target=await disputeTarget(db,ledger(body.ledger),uuid(id));
    if(!target||actor!==target.ownerId&&actor!==target.sourceAuthorId) throw new WorkError(404,'NOT_FOUND');
    const review=await openDispute(db,actor,'appeal',target,reason(body.reason));
    return {status:201,data:{id:review,state:'pending'}};
  });
}

export function reportContribution(actor:string,key:string|null,body:Body) {
  return runIntent(actor,key,'report',body,async db=>{
    fields(body,['ledger','contributionId','reason']);
    await lockContributions(db);
    const target=await disputeTarget(db,ledger(body.ledger),uuid(body.contributionId));
    if(!target) throw new WorkError(404,'NOT_FOUND');
    if(actor!==target.ownerId&&actor!==target.sourceAuthorId) {
      const visible=await db.query(`select 1 from public.content_versions v join public.works w on w.id=v.work_id
        join public.use_objects u on u.host_work_id=w.id and u.kind='single'
        join public.sentence_grants g on g.use_object_id=u.id and g.sentence_version_id=v.id and g.purpose='display' and g.state='granted'
        join public.sentence_grants current on current.use_object_id=u.id and current.sentence_version_id=w.current_version_id
          and current.purpose='display' and current.state='granted'
        left join public.local_fact_editions f on f.version_id=v.id
        where v.id=$1 and w.state='published' and (v.stamp_code<>'sourced_fact' or f.approved_at is not null)`,[target.versionId]);
      if(!visible.rowCount) throw new WorkError(404,'NOT_FOUND');
    }
    const review=await openDispute(db,actor,'report',target,reason(body.reason));
    return {status:201,data:{id:review,state:'pending'}};
  });
}

// The ordinary work report keeps its own receipt. A report also holds any
// existing awards on the work and the evidence it supplied to other works.
export async function reportRankWork(db:PoolClient,actor:string,workId:string,why:string) {
  const {rows:[candidate]}=await db.query<{id:string}>(`select c.version_id as id from public.s7_candidate_versions c
    join public.works w on w.current_version_id=c.version_id where w.id=$1 and w.state='published'`,[workId]);
  if(!candidate) return [];
  const disputes:string[]=[];
  const {rows:[base]}=await db.query<{id:string}>('select public.s7_candidate($1) as id',[candidate.id]);
  const own=await disputeTarget(db,'base',base.id);
  if(own) disputes.push(await openDispute(db,actor,'report',own,why));
  const {rows:related}=await db.query<{id:string}>(`select id from public.contribution_evidence where state in ('counted','pending')
    and (source_work_id=$1 or canonical_work_id=$1) order by id`,[workId]);
  for(const evidence of related) {
    const target=await disputeTarget(db,'evidence',evidence.id);
    if(target) disputes.push(await openDispute(db,actor,'report',target,why));
  }
  return disputes;
}

export async function rankRoles(actor:string) {
  return (await pool().query<{editor:boolean;reviewer:boolean}>(`select
    exists(select 1 from public.contribution_editors where account_id=$1 and available) as editor,
    exists(select 1 from public.editorial_reviewers where account_id=$1 and available) as reviewer`,[actor])).rows[0];
}
