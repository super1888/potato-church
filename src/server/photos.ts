import {createHash} from 'node:crypto';
import type {PoolClient} from 'pg';
import {pool,validId} from './db';
import {grantPrecondition} from './grants';
import {lockKitchenHosts} from './kitchen';
import {kitchenLimit} from './kitchen-limits';
import {boundedBytes,encodePhoto,maxPhotoBytes} from './photo-encoding';
import {photoStorage,storedPhoto} from './photo-storage';
import {intentDigest,runIntent} from './s2-intents';
import {claimIntent,completeIntent,outcome,requireIntentKey,WorkError,type Intent} from './works';

type Reader=Pick<PoolClient,'query'>;
const uploadLease=30;
const photoHash=(bytes:Buffer)=>createHash('sha256').update(bytes).digest('hex');
type PhotoTarget={workId:string;useObjectId:string;versionId:string};
type UploadAsset={id:string;object_key:string};
type StoredPhoto={id:string;objectKey:string;versionId:string;width:number;height:number;byteLength:number;sha256:string;revision:number};
export type PhotoOption={id:string;versionId:string;revision:number;display:number|null;export:number|null;shown:boolean;exportable:boolean};

export class PhotoQuotaError extends WorkError {
  constructor(readonly resetAt:Date) {super(429,'PHOTO_DAILY_LIMIT');}
}

async function target(db:Reader,actor:string,workId:string,versionId:string) {
  if(!validId(workId)||!validId(versionId)) throw new WorkError(404,'NOT_FOUND');
  const {rows:[host]}=await db.query<PhotoTarget>(`select w.id as "workId",u.id as "useObjectId",v.id as "versionId"
    from public.works w join public.use_objects u on u.host_work_id=w.id and u.kind='single'
    join public.content_versions v on v.id=w.current_version_id and v.stamp_code='personal_recipe' and not v.is_ai and v.body ? 'recipe'
    where w.id=$1 and w.owner_id=$2 and v.author_id=$2 and v.id=$3 and w.state in ('private','published')`,[workId,actor,versionId]);
  if(!host) throw new WorkError(404,'NOT_FOUND');
  return host;
}

async function discardProcessing(asset:UploadAsset,workId:string,putStarted:boolean) {
  const db=pool();
  const result=await db.query("update public.recipe_media set state='discarded' where id=$1 and state='processing'",[asset.id]);
  if(!putStarted) return;
  if(result.rowCount) {
    await photoStorage().remove(asset.object_key);
  } else {
    // A cascade can win while the put is in flight. Re-register a late put even
    // if a cleanup worker has already visited the former manifest.
    await db.query(`insert into public.recipe_media_deletions(object_key,media_id,work_id,delete_after)
      select $1,$2,$3,clock_timestamp() where not exists(select 1 from public.recipe_media where id=$2)
      on conflict(object_key) do update set generation=recipe_media_deletions.generation+1`,
      [asset.object_key,asset.id,workId]);
  }
}

async function chargeUploadAttempt(db:PoolClient,actor:string) {
  const {rows:[quota]}=await db.query<{accepted:boolean;resetAt:Date}>(`with day as (
    select (statement_timestamp() at time zone 'UTC')::date as utc_day
  ), charged as (
    insert into public.recipe_media_attempt_days(account_id,utc_day,attempts) select $1,utc_day,1 from day
    on conflict(account_id,utc_day) do update set attempts=recipe_media_attempt_days.attempts+1
      where recipe_media_attempt_days.attempts<$2 returning 1
  ) select exists(select 1 from charged) as accepted,((utc_day+1)::timestamp at time zone 'UTC') as "resetAt" from day`,
    [actor,kitchenLimit('POTATO_PHOTO_DAILY_ATTEMPTS',30)]);
  if(!quota.accepted) throw new PhotoQuotaError(quota.resetAt);
}

async function reservePhoto(actor:string,key:string,host:PhotoTarget,digest:string|null) {
  const db=await pool().connect();
  try {
    await db.query('begin');
    // Same-key replay and attempts across different works share the account lock.
    // A host lock protects both slot reservation and the transition to ready.
    await db.query("select pg_advisory_xact_lock(hashtextextended('recipe-photo:' || $1::uuid::text,0))",[actor]);
    const reserved=digest?await claimIntent(actor,key,'photo_upload',digest,uploadLease,db):null;
    if(reserved&&'receipt' in reserved) {
      await db.query('commit');
      return reserved;
    }
    await lockKitchenHosts(db,[host.workId]);
    await target(db,actor,host.workId,host.versionId);
    await chargeUploadAttempt(db,actor);
    if(!reserved) {
      await db.query('commit');
      return null;
    }
    const {claim}=reserved;
    const {rows:[{occupied}]}=await db.query<{occupied:number}>(`select count(*)::int as occupied from public.recipe_media m
      join public.operation_intents i on i.id=m.upload_id where m.work_id=$1 and m.version_id=$2
      and (m.state='ready' or (m.state='processing' and i.state='pending'
        and i.execution_generation=m.execution_generation and i.lease_until>statement_timestamp()))`,[host.workId,host.versionId]);
    if(occupied>=kitchenLimit('POTATO_PHOTOS_PER_VERSION',6)) {
      const {rows:[receipt]}=await db.query<Intent>(`update public.operation_intents set state='failed',
        http_status=409,error_code='PHOTO_VERSION_LIMIT' where id=$1 returning *`,[claim.id]);
      await db.query('commit');
      return {receipt};
    }
    const {rows:[asset]}=await db.query<UploadAsset>(`insert into public.recipe_media
      (owner_id,work_id,version_id,use_object_id,upload_id,execution_generation) values($1,$2,$3,$4,$5,$6)
      returning id,object_key`,[actor,host.workId,host.versionId,host.useObjectId,claim.id,claim.execution_generation]);
    await db.query('commit');
    return {claim,asset};
  } catch(error) {
    await db.query('rollback').catch(()=>{});
    throw error;
  } finally {db.release();}
}

export async function uploadPhoto(actor:string,key:string|null,workId:string,versionId:string,request:Request) {
  const host=await target(pool(),actor,workId,versionId);
  requireIntentKey(key);
  let original;
  try {
    if(Number(request.headers.get('content-length'))>maxPhotoBytes) throw new WorkError(422,'PHOTO_TOO_LARGE');
    original=await boundedBytes(request.body,maxPhotoBytes);
  }
  catch(error) {
    // A rejected body has no usable content digest, but still consumes an attempt.
    await reservePhoto(actor,key,host,null);
    if(error instanceof WorkError) throw error;
    throw new WorkError(503,'PHOTO_PROCESSING_INTERRUPTED');
  }
  const digest=intentDigest('photo_upload',{host,sha256:photoHash(original)});
  const claimed=(await reservePhoto(actor,key,host,digest))!;
  if('receipt' in claimed) return outcome(claimed.receipt);
  const {claim,asset}=claimed;
  let putStarted=false;
  try {
    let encoded;
    try {encoded=await encodePhoto(original,request.signal);}
    catch(error) {
      if(error instanceof WorkError&&error.status<500) return await completeIntent(claim,async()=>{throw error;});
      throw error;
    }
    putStarted=true;
    try {await photoStorage().put(asset.object_key,encoded.bytes,request.signal);}
    catch {throw new WorkError(503,'PHOTO_STORAGE_UNAVAILABLE');}
    if(request.signal.aborted) throw new WorkError(503,'PHOTO_PROCESSING_INTERRUPTED');
    return await completeIntent(claim,async db=>{
      await lockKitchenHosts(db,[host.workId]);
      await target(db,actor,host.workId,host.versionId);
      const updated=await db.query(`update public.recipe_media m set state='ready',width=$2,height=$3,byte_length=$4,sha256=$5
        from public.operation_intents i where m.id=$1 and m.state='processing' and i.id=m.upload_id
        and i.execution_generation=m.execution_generation and i.lease_until>clock_timestamp()`,
        [asset.id,encoded.width,encoded.height,encoded.bytes.length,photoHash(encoded.bytes)]);
      if(!updated.rowCount) throw new WorkError(409,'PHOTO_CHANGED');
      return {status:201,ref:{id:asset.id,workId:host.workId,versionId:host.versionId}};
    });
  } finally {
    // Keep the discarded manifest if a storage response was lost. The daily
    // maintenance run can remove any object that finished writing after that failure.
    await discardProcessing(asset,host.workId,putStarted).catch(()=>{console.error('Could not discard an incomplete recipe photo.');});
  }
}

const photoColumns=`m.id,m.object_key as "objectKey",m.version_id as "versionId",m.width,m.height,
  m.byte_length as "byteLength",m.sha256,m.revision`;
const photoRecord=`from public.recipe_media m
  join public.works w on w.id=m.work_id join public.use_objects u on u.id=m.use_object_id and u.host_work_id=w.id`;

async function getReadablePhoto(id:string,actor:string|null,preview:boolean) {
  if(!validId(id)) return null;
  const {rows:[photo]}=await pool().query<StoredPhoto>(`select ${photoColumns} ${photoRecord} where m.id=$1 and m.state='ready'
    and (m.private_until is null or m.private_until>statement_timestamp())
    and (($2::boolean and $3::uuid=m.owner_id and w.state in ('published','private')) or (not $2::boolean
      and w.state='published' and w.current_version_id=m.version_id and exists (select 1 from public.sentence_grants g
        where g.use_object_id=u.id and g.sentence_version_id=m.version_id and g.purpose='display' and g.state='granted')
      and exists (select 1 from public.recipe_media_grants h where h.media_id=m.id and h.use_object_id=u.id
        and h.purpose='display' and h.state='granted')))`,[id,preview,actor]);
  return photo??null;
}

export async function verifyPhotoBytes(photo:Pick<StoredPhoto,'id'|'objectKey'|'sha256'|'byteLength'>,signal?:AbortSignal) {
  try {
    const bytes=await storedPhoto(photo.objectKey,signal);
    if(bytes.length!==photo.byteLength||photoHash(bytes)!==photo.sha256) throw new WorkError(503,'PHOTO_STORAGE_UNAVAILABLE');
    return bytes;
  } catch(error) {
    // A file can be deleted after the export snapshot was taken.
    const {rowCount}=await pool().query(`select 1 from public.recipe_media where id=$1 and state='ready'
      and (private_until is null or private_until>statement_timestamp())`,[photo.id]);
    if(!rowCount) throw new WorkError(410,'WORK_WITHDRAWN');
    throw error;
  }
}

export async function readPhoto(id:string,actor:string|null,preview:boolean,head:boolean,signal?:AbortSignal) {
  const photo=await getReadablePhoto(id,actor,preview);
  if(!photo) throw new WorkError(404,'NOT_FOUND');
  if(head) return {size:photo.byteLength};
  let bytes;
  try {bytes=await verifyPhotoBytes(photo,signal);}
  catch(error) {
    if(!await getReadablePhoto(id,actor,preview)) throw new WorkError(404,'NOT_FOUND');
    throw error;
  }
  const current=await getReadablePhoto(id,actor,preview);
  if(!current||current.sha256!==photo.sha256||current.revision!==photo.revision) throw new WorkError(404,'NOT_FOUND');
  return {size:photo.byteLength,bytes};
}

export async function photoOptions(workId:string,versionId:string,actor:string|null) {
  const {rows}=await pool().query<PhotoOption>(`select m.id,m.version_id as "versionId",case when m.owner_id=$3 then m.revision else 0 end as revision,
    case when m.owner_id=$3 then d.revision end as display,case when m.owner_id=$3 then e.revision end as export,
    coalesce(d.state='granted',false) as shown,coalesce(m.owner_id=$3 and e.state='granted',false) as exportable
    from public.recipe_media m join public.works w on w.id=m.work_id and w.current_version_id=m.version_id and w.state='published'
    join public.sentence_grants g on g.use_object_id=m.use_object_id and g.sentence_version_id=m.version_id and g.purpose='display' and g.state='granted'
    left join public.recipe_media_grants d on d.media_id=m.id and d.use_object_id=m.use_object_id and d.purpose='display'
    left join public.recipe_media_grants e on e.media_id=m.id and e.use_object_id=m.use_object_id and e.purpose='export'
    where m.work_id=$1 and m.version_id=$2 and m.state='ready' and ($3::uuid=m.owner_id or d.state='granted')
    order by m.created_at,m.id`,[workId,versionId,actor]);
  return rows;
}

type OwnedPhoto=PhotoTarget & {id:string;state:string;revision:number};
async function ownedPhoto(db:PoolClient,actor:string,id:string) {
  if(!validId(id)) throw new WorkError(404,'NOT_FOUND');
  const {rows:[row]}=await db.query<{work_id:string}>('select work_id from public.recipe_media where id=$1 and owner_id=$2',[id,actor]);
  if(!row) throw new WorkError(404,'NOT_FOUND');
  await lockKitchenHosts(db,[row.work_id]);
  const {rows:[photo]}=await db.query<OwnedPhoto>(`select id,work_id as "workId",use_object_id as "useObjectId",
    version_id as "versionId",state,revision from public.recipe_media where id=$1 and owner_id=$2 for update`,[id,actor]);
  if(!photo||!['ready','withdrawn'].includes(photo.state)) throw new WorkError(404,'NOT_FOUND');
  return photo;
}

export function grantPhoto(actor:string,key:string|null,id:string,purpose:string,body:Record<string,unknown>,headers:Headers) {
  return runIntent(actor,key,'photo_grant',{id,purpose,body,match:headers.get('if-match'),none:headers.get('if-none-match')},async db=>{
    const photo=await ownedPhoto(db,actor,id);
    if(purpose!=='display'&&purpose!=='export') throw new WorkError(422,'INVALID_PURPOSE');
    if(Object.keys(body).some(field=>!['state','contentChecked','expectedRevision'].includes(field))||
      body.state!=='granted'&&body.state!=='withdrawn') throw new WorkError(422,'INVALID_STATE');
    if(photo.state!=='ready') throw new WorkError(410,'WORK_WITHDRAWN');
    if(body.state==='granted') {
      await target(db,actor,photo.workId,photo.versionId);
      if(body.contentChecked!==true) throw new WorkError(422,'PHOTO_REVIEW_REQUIRED');
    }
    const precondition=grantPrecondition(headers,body.expectedRevision);
    const {rows:[existing]}=await db.query<{revision:number}>(`select revision from public.recipe_media_grants
      where media_id=$1 and use_object_id=$2 and purpose=$3`,[id,photo.useObjectId,purpose]);
    if((existing?.revision??'create')!==precondition) throw new WorkError(412,'VERSION_CHANGED');
    await db.query(`insert into public.recipe_media_grants(media_id,use_object_id,purpose,state) values($1,$2,$3,$4)
      on conflict(media_id,use_object_id,purpose) do update set state=excluded.state,revision=recipe_media_grants.revision+1`,
      [id,photo.useObjectId,purpose,body.state]);
    await db.query('update public.use_objects set revision=revision+1 where id=$1',[photo.useObjectId]);
    return {status:200,data:{id,purpose}};
  });
}

export async function withdrawPhoto(actor:string,key:string|null,id:string,body:Record<string,unknown>,headers:Headers) {
  const result=await runIntent(actor,key,'photo_withdraw',{id,body,match:headers.get('if-match')},async db=>{
    const photo=await ownedPhoto(db,actor,id);
    if(Object.keys(body).some(field=>field!=='expectedRevision')) throw new WorkError(422,'UNKNOWN_FIELD');
    if(grantPrecondition(headers,body.expectedRevision)!==photo.revision) throw new WorkError(412,'VERSION_CHANGED');
    if(photo.state!=='ready') throw new WorkError(410,'WORK_WITHDRAWN');
    await db.query("update public.recipe_media set state='withdrawn',revision=revision+1 where id=$1",[id]);
    await db.query('update public.use_objects set revision=revision+1 where id=$1',[photo.useObjectId]);
    return {status:200,data:{id}};
  });
  if(result.status===200) await deleteQueuedPhotos({mediaId:id}).catch(()=>{console.error('Could not drain a withdrawn recipe photo.');});
  return result;
}

export async function readPhotoReceipt(actor:string,operation:string,ref:{id:string;purpose?:string}) {
  const {rows:[photo]}=await pool().query<{workId:string;versionId:string;state:string;revision:number}>(`select work_id as "workId",
    version_id as "versionId",state,revision from public.recipe_media where id=$1 and owner_id=$2`,[ref.id,actor]);
  if(!photo) return null;
  if(operation==='photo_withdraw') return {id:ref.id,state:photo.state,revision:photo.revision};
  if(photo.state!=='ready'||!await getReadablePhoto(ref.id,actor,true)) return null;
  if(operation==='photo_upload') return {id:ref.id,...photo};
  const {rows:[grant]}=await pool().query<{state:string;revision:number}>(`select state,revision from public.recipe_media_grants
    where media_id=$1 and purpose=$2`,[ref.id,ref.purpose]);
  return grant?{id:ref.id,...grant}:null;
}

export type PhotoDependency=StoredPhoto & {grantRevision:number};
export async function exportPhotos(db:PoolClient,objectId:string,actor:string,versions:string[],ids:string[]) {
  const {rows}=await db.query<PhotoDependency>(`select ${photoColumns},g.revision as "grantRevision" ${photoRecord}
    join public.recipe_media_grants g on g.media_id=m.id and g.use_object_id=u.id and g.purpose='export' and g.state='granted'
    where u.id=$1 and m.owner_id=$2 and m.version_id=any($3) and m.id=any($4) and m.state='ready'
      and w.state='published' and w.current_version_id=m.version_id order by m.created_at,m.id`,[objectId,actor,versions,ids]);
  if(rows.length!==ids.length) throw new WorkError(410,'WORK_WITHDRAWN');
  return rows;
}

export async function deleteQueuedPhotos(scope:{workId?:string;mediaId?:string}={}) {
  const db=pool();
  const {rows}=await db.query<{object_key:string;generation:number}>(`select object_key,generation from public.recipe_media_deletions
    where delete_after<=statement_timestamp() and ($1::uuid is null or work_id=$1) and ($2::uuid is null or media_id=$2)
    order by delete_after,object_key limit $3`,[scope.workId??null,scope.mediaId??null,scope.workId||scope.mediaId?10:40]);
  let removed=0;
  const stillCurrent=`(object_key,generation) in (select * from unnest($1::uuid[],$2::integer[]))`;
  for(let offset=0;offset<rows.length;offset+=10) {
    const batch=rows.slice(offset,offset+10);
    const results=await Promise.allSettled(batch.map(async row=>photoStorage().remove(row.object_key)));
    const deleted=batch.filter((_,i)=>results[i].status==='fulfilled');
    if(deleted.length) {
      const result=await db.query(`delete from public.recipe_media_deletions where ${stillCurrent}`,
        [deleted.map(row=>row.object_key),deleted.map(row=>row.generation)]);
      removed+=result.rowCount??0;
    }
    const failed=batch.filter((_,i)=>results[i].status==='rejected');
    if(failed.length) {
      console.error('Recipe photo deletion will be retried.');
      if(!scope.workId&&!scope.mediaId) await db.query(`update public.recipe_media_deletions
        set delete_after=clock_timestamp()+interval '5 minutes' where ${stillCurrent}`,
        [failed.map(row=>row.object_key),failed.map(row=>row.generation)]);
    }
  }
  return removed;
}

export async function purgeAbandonedPhotos() {
  const db=pool();
  await db.query(`with expired as (
    select id from public.recipe_media where state='ready' and private_until<=statement_timestamp()
    order by private_until,id limit 100 for update skip locked
  ) update public.recipe_media m set state='withdrawn',revision=revision+1 from expired where m.id=expired.id`);
  await db.query(`with expired as (
    select m.id from public.recipe_media m join public.operation_intents i on i.id=m.upload_id
    where m.created_at<statement_timestamp()-interval '2 minutes' and
      (m.state='discarded' or (m.state='processing' and (i.state<>'pending' or i.lease_until<=statement_timestamp()
        or i.execution_generation<>m.execution_generation))) order by m.created_at,m.id limit 100 for update of m skip locked
  ) delete from public.recipe_media m using expired where m.id=expired.id`);
  return deleteQueuedPhotos();
}
