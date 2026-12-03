import {randomUUID} from 'node:crypto';
import type {PoolClient} from 'pg';
import {pool,validId} from './db';
import {lockKitchenHosts} from './kitchen';
import {isOfficialByline} from './official-ai';
import {appendSingleVersion} from './single-version';
import {isObject,WorkError,type Locale} from './works';

export type FactSource={title:string;publisher:string;url:string;locator:string};
export type LocalFact={title:string;claim:string;sources:FactSource[]};

function required(value:unknown,max:number,code:string) {
  if(typeof value!=='string'||!value.trim()||value.length>max||value.includes('\0')) throw new WorkError(422,code);
  return value.trim();
}

function source(input:unknown):FactSource {
  if(!isObject(input)||Object.keys(input).some(key=>!['title','publisher','url','locator'].includes(key)))
    throw new WorkError(422,'FACT_SOURCE_REQUIRED');
  const raw=required(input.url,2048,'FACT_SOURCE_REQUIRED');
  let url:URL;
  try {url=new URL(raw);} catch {throw new WorkError(422,'FACT_SOURCE_REQUIRED');}
  if(url.protocol!=='https:'||url.username||url.password||url.pathname==='/') throw new WorkError(422,'FACT_SOURCE_REQUIRED');
  return {url:url.href,title:required(input.title,200,'FACT_SOURCE_REQUIRED'),
    publisher:required(input.publisher,120,'FACT_SOURCE_REQUIRED'),locator:required(input.locator,300,'FACT_SOURCE_REQUIRED')};
}

function parseFact(body:Record<string,unknown>):{locale:Locale;credit:string;fact:LocalFact;
  correction:{workId:string;versionId:string;reason:string}|null} {
  if(Object.keys(body).some(key=>!['kind','locale','credit','displayConsent','fact','correction'].includes(key)))
    throw new WorkError(422,'UNKNOWN_FIELD');
  if(body.kind!=='sourced_fact') throw new WorkError(422,'FACT_REQUIRED');
  const locale=body.locale;
  if(locale!=='zh'&&locale!=='en') throw new WorkError(422,'INVALID_LOCALE');
  if(body.displayConsent!==true) throw new WorkError(422,'DISPLAY_CONSENT_REQUIRED');
  const credit=required(body.credit,120,'INVALID_CREDIT');
  if(isOfficialByline(credit)) throw new WorkError(422,'RESERVED_BYLINE');
  const input=body.fact;
  if(!isObject(input)||Object.keys(input).some(key=>!['title','claim','sources'].includes(key))) throw new WorkError(422,'FACT_REQUIRED');
  if(!Array.isArray(input.sources)||!input.sources.length||input.sources.length>5) throw new WorkError(422,'FACT_SOURCE_REQUIRED');
  const fact:LocalFact={title:required(input.title,200,'FACT_TITLE_REQUIRED'),claim:required(input.claim,4000,'FACT_CLAIM_REQUIRED'),
    sources:input.sources.map(source)};
  const target=body.correction;
  if(target===undefined) return {locale,credit,fact,correction:null};
  if(!isObject(target)||Object.keys(target).some(key=>!['workId','versionId','reason'].includes(key))||
    typeof target.workId!=='string'||!validId(target.workId)||typeof target.versionId!=='string'||!validId(target.versionId))
    throw new WorkError(422,'INVALID_SOURCE');
  return {locale,credit,fact,correction:{workId:target.workId.toLowerCase(),versionId:target.versionId.toLowerCase(),
    reason:required(target.reason,1500,'CORRECTION_REASON_REQUIRED')}};
}

export function factSourceWork(body:Record<string,unknown>) {
  const target=body.correction;
  return body.kind==='sourced_fact'&&isObject(target)&&typeof target.workId==='string'&&validId(target.workId)
    ? target.workId.toLowerCase():null;
}

type ExistingFact={id:string;objectId:string;versionId:string};

export async function submitLocalFact(db:PoolClient,actor:string,body:Record<string,unknown>,existing?:ExistingFact) {
  const {locale,credit,fact,correction}=parseFact(body);
  if(correction) {
    if(existing?.id===correction.workId) throw new WorkError(422,'INVALID_SOURCE');
    if(!existing) await lockKitchenHosts(db,[correction.workId]);
    const readable=await db.query(`select 1 from public.works w join public.use_objects u on u.host_work_id=w.id
      join public.content_versions v on v.work_id=w.id and v.id=$2
      join public.local_fact_editions f on f.version_id=v.id and f.approved_at is not null
      join public.sentence_grants g on g.use_object_id=u.id and g.sentence_version_id=v.id and g.purpose='display' and g.state='granted'
      join public.sentence_grants current on current.use_object_id=u.id and current.sentence_version_id=w.current_version_id
        and current.purpose='display' and current.state='granted'
      where w.id=$1 and w.state='published'`,[correction.workId,correction.versionId]);
    if(!readable.rowCount) throw new WorkError(404,'NOT_FOUND');
  }
  const id=existing?.id??randomUUID();
  const objectId=existing?.objectId??randomUUID();
  if(!existing) {
    await db.query('insert into public.works(id,owner_id) values($1,$2)',[id,actor]);
    await db.query("insert into public.use_objects(id,host_work_id,owner_id,kind) values($1,$2,$3,'single')",[objectId,id,actor]);
  }
  const version=await appendSingleVersion(db,id,objectId,actor,'original',locale,credit,{fact},'sourced_fact',false);
  await db.query('insert into public.local_fact_editions(version_id,expected_work_revision) values($1,$2)',
    [version.versionId,version.revision]);
  if(correction) await db.query(`insert into public.reference_edges(from_version_id,to_version_id,kind,detail,author_id)
    values($1,$2,'sourced_addition',$3,$4)`,[version.versionId,correction.versionId,correction.reason,actor]);
  else if(existing) await db.query(`insert into public.reference_edges(from_version_id,to_version_id,kind,detail,author_id)
    select $1,to_version_id,kind,detail,author_id from public.reference_edges
    where from_version_id=$2 and kind='sourced_addition' and state='active'`,[version.versionId,existing.versionId]);
  return {id,workId:id,useObjectId:objectId,versionId:version.versionId,state:'pending_review',stampCode:'sourced_fact'};
}

export async function readFactSubmission(actor:string,ref:{id:string;versionId?:string}) {
  const {rows:[edition]}=await pool().query<{id:string;workId:string;useObjectId:string;versionId:string;stampCode:string;state:string}>(`
    select w.id,w.id as "workId",u.id as "useObjectId",v.id as "versionId",v.stamp_code as "stampCode",
      case when f.approved_at is null then 'pending_review' else 'approved' end as state
    from public.local_fact_editions f join public.content_versions v on v.id=f.version_id
    join public.works w on w.id=v.work_id join public.use_objects u on u.host_work_id=w.id
    where v.id=$1 and w.id=$2 and v.author_id=$3 and w.state in ('private','published')`,[ref.versionId,ref.id,actor]);
  return edition??null;
}

export async function readFirstFactSubmission(actor:string,id:string) {
  const {rows:[first]}=await pool().query<{id:string}>(`select id from public.content_versions
    where work_id=$1 and seq=1 and author_id=$2 and stamp_code='sourced_fact' and author_kind='human'`,[id,actor]);
  return first?readFactSubmission(actor,{id,versionId:first.id}):null;
}

type FactLink={id:string;direction:'source'|'addition';workId:string|null;versionId:string|null;title:string|null;credit:string|null;reason:string|null};
export async function readFactLinks(id:string,versionId?:string):Promise<FactLink[]> {
  const {rows}=await pool().query<FactLink>(`with relevant as (
    select e.id,e.detail,origin.work_id as origin,origin.id as original,new.work_id as addition,new.id as response,
      case when new.work_id=$1 then origin.id else new.id end as other_id
    from public.reference_edges e join public.content_versions origin on origin.id=e.to_version_id
    join public.local_fact_editions original_approval on original_approval.version_id=origin.id and original_approval.approved_at is not null
    join public.content_versions new on new.id=e.from_version_id
    join public.local_fact_editions new_approval on new_approval.version_id=new.id and new_approval.approved_at is not null
    join public.works source on source.id=new.work_id
    where e.kind='sourced_addition' and e.state='active' and (
      (new.work_id=$1 and new.id=coalesce($2,source.current_version_id)) or
      (origin.work_id=$1 and ($2::uuid is null or origin.id=$2) and new.id=source.current_version_id))
  ), visible as (
    select r.*,v.work_id,v.id as version,v.body#>>'{fact,title}' as title,v.credit,
      w.state='published' and g.state='granted' and current.state='granted' as public
    from relevant r join public.content_versions v on v.id=r.other_id
    join public.works w on w.id=v.work_id and w.published_at is not null
    join public.use_objects u on u.host_work_id=w.id
    join public.sentence_grants g on g.use_object_id=u.id and g.sentence_version_id=v.id and g.purpose='display'
    left join public.sentence_grants current on current.use_object_id=u.id and current.sentence_version_id=w.current_version_id
      and current.purpose='display'
  ) select id,case when origin=$1 then 'addition' else 'source' end as direction,
    case when public then work_id end as "workId",case when public then version end as "versionId",
    case when public then title end as title,case when public then credit end as credit,case when public then detail end as reason
    from visible where public or addition=$1 order by id limit 50`,[id,versionId??null]);
  return rows;
}
