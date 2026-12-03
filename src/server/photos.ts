import {createHash} from 'node:crypto';
import type {PoolClient} from 'pg';
import {pool,validId} from './db';
import {grantPrecondition} from './grants';
import {lockKitchenHosts} from './kitchen';
import {boundedBytes,encodePhoto,maxPhotoBytes} from './photo-encoding';
import {photoStorage,storedPhoto} from './photo-storage';
import {intentDigest,runIntent} from './s2-intents';
import {claimIntent,completeIntent,outcome,WorkError} from './works';

type Reader=Pick<PoolClient,'query'>;
const uploadLease=30;
const photoHash=(bytes:Buffer)=>createHash('sha256').update(bytes).digest('hex');
type PhotoTarget={workId:string;useObjectId:string;versionId:string};
type StoredPhoto={id:string;objectKey:string;versionId:string;width:number;height:number;byteLength:number;sha256:string;revision:number};
export type PhotoOption={id:string;versionId:string;revision:number;display:number|null;export:number|null;shown:boolean;exportable:boolean};

async function target(db:Reader,actor:string,workId:string,versionId:string) {
  if(!validId(workId)||!validId(versionId)) throw new WorkError(404,'NOT_FOUND');
  const {rows:[host]}=await db.query<PhotoTarget>(`select w.id as "workId",u.id as "useObjectId",v.id as "versionId"
    from public.works w join public.use_objects u on u.host_work_id=w.id and u.kind='single'
    join public.content_versions v on v.id=w.current_version_id and v.stamp_code='personal_recipe' and not v.is_ai and v.body ? 'recipe'
    where w.id=$1 and w.owner_id=$2 and v.author_id=$2 and v.id=$3 and w.state in ('private','published')`,[workId,actor,versionId]);
  if(!host) throw new WorkError(404,'NOT_FOUND');
  return host;
}

async function discardProcessing(id:string,stored:boolean) {
  const {rows:[photo]}=await pool().query<{object_key:string}>(`update public.recipe_media set state='discarded'
    where id=$1 and state='processing' returning object_key`,[id]);
  if(photo&&stored) await photoStorage().remove(photo.object_key);
}

export async function uploadPhoto(actor:string,key:string|null,workId:string,versionId:string,request:Request) {
  const host=await target(pool(),actor,workId,versionId);
  if(Number(request.headers.get('content-length'))>maxPhotoBytes) throw new WorkError(422,'PHOTO_TOO_LARGE');
  let original;
  try {original=await boundedBytes(request.body,maxPhotoBytes);}
  catch(error) {
    if(error instanceof WorkError) throw error;
    throw new WorkError(503,'PHOTO_PROCESSING_INTERRUPTED');
  }
  const digest=intentDigest('photo_upload',{host,sha256:photoHash(original)});
  const claimed=await claimIntent(actor,key,'photo_upload',digest,uploadLease);
  if('receipt' in claimed) return outcome(claimed.receipt);
  const {claim}=claimed;
  const {rows:[asset]}=await pool().query<{id:string;object_key:string}>(`insert into public.recipe_media
    (owner_id,work_id,version_id,use_object_id,upload_id,execution_generation) values($1,$2,$3,$4,$5,$6)
    returning id,object_key`,[actor,host.workId,host.versionId,host.useObjectId,claim.id,claim.execution_generation]);
  let stored=false;
  try {
    const encoded=await encodePhoto(original,request.signal);
    stored=true;
    try {await photoStorage().put(asset.object_key,encoded.bytes,request.signal);}
    catch {throw new WorkError(503,'PHOTO_STORAGE_UNAVAILABLE');}
    if(request.signal.aborted) throw new WorkError(503,'PHOTO_PROCESSING_INTERRUPTED');
    return await completeIntent(claim,async db=>{
      await lockKitchenHosts(db,[host.workId]);
      await target(db,actor,host.workId,host.versionId);
      const updated=await db.query(`update public.recipe_media set state='ready',width=$2,height=$3,byte_length=$4,sha256=$5
        where id=$1 and state='processing'`,[asset.id,encoded.width,encoded.height,encoded.bytes.length,photoHash(encoded.bytes)]);
      if(!updated.rowCount) throw new WorkError(409,'PHOTO_CHANGED');
      return {status:201,ref:{id:asset.id,workId:host.workId,versionId:host.versionId}};
    });
  } catch(error) {
    if(error instanceof WorkError&&error.status<500) return completeIntent(claim,async()=>{throw error;});
    throw error;
  } finally {
    // Keep the discarded manifest if a storage response was lost. The daily
    // maintenance run can remove any object that finished writing after that failure.
    await discardProcessing(asset.id,stored).catch(()=>{console.error('Could not discard an incomplete recipe photo.');});
  }
}

const photoColumns=`m.id,m.object_key as "objectKey",m.version_id as "versionId",m.width,m.height,
  m.byte_length as "byteLength",m.sha256,m.revision`;
const photoRecord=`from public.recipe_media m
  join public.works w on w.id=m.work_id join public.use_objects u on u.id=m.use_object_id and u.host_work_id=w.id`;

async function getReadablePhoto(id:string,actor:string|null,preview:boolean) {
  if(!validId(id)) return null;
  const {rows:[photo]}=await pool().query<StoredPhoto>(`select ${photoColumns} ${photoRecord} where m.id=$1 and m.state='ready'
    and (($2::boolean and $3::uuid=m.owner_id and w.state in ('published','private')) or (not $2::boolean
      and w.state='published' and w.current_version_id=m.version_id and exists (select 1 from public.sentence_grants g
        where g.use_object_id=u.id and g.sentence_version_id=m.version_id and g.purpose='display' and g.state='granted')
      and exists (select 1 from public.recipe_media_grants h where h.media_id=m.id and h.use_object_id=u.id
        and h.purpose='display' and h.state='granted')))`,[id,preview,actor]);
  return photo??null;
}

export async function verifyPhotoBytes(photo:Pick<StoredPhoto,'objectKey'|'sha256'|'byteLength'>,signal?:AbortSignal) {
  const bytes=await storedPhoto(photo.objectKey,signal);
  if(bytes.length!==photo.byteLength||photoHash(bytes)!==photo.sha256) throw new WorkError(503,'PHOTO_STORAGE_UNAVAILABLE');
  return bytes;
}

export async function readPhoto(id:string,actor:string|null,preview:boolean,head:boolean,signal?:AbortSignal) {
  const photo=await getReadablePhoto(id,actor,preview);
  if(!photo) throw new WorkError(404,'NOT_FOUND');
  if(head) return {size:photo.byteLength};
  const bytes=await verifyPhotoBytes(photo,signal);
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

export function withdrawPhoto(actor:string,key:string|null,id:string,body:Record<string,unknown>,headers:Headers) {
  return runIntent(actor,key,'photo_withdraw',{id,body,match:headers.get('if-match')},async db=>{
    const photo=await ownedPhoto(db,actor,id);
    if(Object.keys(body).some(field=>field!=='expectedRevision')) throw new WorkError(422,'UNKNOWN_FIELD');
    if(grantPrecondition(headers,body.expectedRevision)!==photo.revision) throw new WorkError(412,'VERSION_CHANGED');
    if(photo.state!=='ready') throw new WorkError(410,'WORK_WITHDRAWN');
    await db.query("update public.recipe_media set state='withdrawn',revision=revision+1 where id=$1",[id]);
    await db.query('update public.use_objects set revision=revision+1 where id=$1',[photo.useObjectId]);
    return {status:200,data:{id}};
  });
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

export async function purgeAbandonedPhotos() {
  const db=pool();
  const {rows}=await db.query<{id:string;object_key:string}>(`with expired as (
    select m.id from public.recipe_media m join public.operation_intents i on i.id=m.upload_id
    where m.created_at<statement_timestamp()-interval '2 minutes' and
      (m.state='discarded' or (m.state='processing' and (i.state<>'pending' or i.lease_until<=statement_timestamp()
        or i.execution_generation<>m.execution_generation))) order by m.created_at,m.id limit 100 for update of m skip locked
  ) update public.recipe_media m set state='discarded' from expired where m.id=expired.id returning m.id,m.object_key`);
  for(const row of rows) {
    await photoStorage().remove(row.object_key);
    await db.query("delete from public.recipe_media where id=$1 and state='discarded'",[row.id]);
  }
  return rows.length;
}
