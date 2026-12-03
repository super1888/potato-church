import {isDeepStrictEqual} from 'node:util';
import type {PoolClient} from 'pg';
import {pool,validId} from './db';
import {exportHost,exportInputs,type Selection} from './export-inputs';
import {grantPrecondition} from './grants';
import {verifyPhotoBytes} from './photos';
import {intentDigest} from './s2-intents';
import type {renderTickets} from './ticket-render';
import {completeIntent,intentByKey,lockExportQuota,outcome,requireIntentKey,WorkError,type Intent} from './works';

type Render=typeof renderTickets;
type PageInfo={n:number;range:string;versionIds:string[]};
type Stored=Selection & {manifest:Awaited<ReturnType<typeof exportInputs>>['manifest']};
// Keep in sync with the statically analyzed maxDuration on POST /api/v1/exports.
const leaseSeconds=30;

export class ExportQuotaError extends WorkError {
  constructor(readonly resetAt:Date) {super(429,'EXPORT_DAILY_LIMIT');}
}

function positiveSetting(name:string,fallback:number) {
  const raw=process.env[name];
  if(raw===undefined) return fallback;
  const value=Number(raw);
  if(!/^\d+$/.test(raw)||!Number.isInteger(value)||value<1||value>2_147_483_647) throw new Error('Invalid '+name);
  return value;
}

function selection(body:Record<string,unknown>):Selection {
  const {locale,useObjectId,workId,template,excerpt=false,sentenceVersionIds,blockIds,mediaIds}=body;
  if(Object.keys(body).some(k=>!['locale','useObjectId','workId','expectedRevision','template','excerpt','sentenceVersionIds','blockIds','mediaIds'].includes(k)))
    throw new WorkError(422,'UNKNOWN_FIELD');
  if(template!=='museum-ticket'||locale!=='en'&&locale!=='zh'||typeof excerpt!=='boolean') throw new WorkError(422,'INVALID_TEMPLATE');
  if(typeof workId!=='string'||!validId(workId)||typeof useObjectId!=='string'||!validId(useObjectId)) throw new WorkError(422,'INVALID_ID');
  if(!Array.isArray(sentenceVersionIds)||!sentenceVersionIds.length||!sentenceVersionIds.every(v=>typeof v==='string'&&validId(v))) throw new WorkError(422,'INVALID_SENTENCES');
  const ids=sentenceVersionIds.map(id=>id.toLowerCase());
  if(new Set(ids).size!==ids.length) throw new WorkError(422,'INVALID_SENTENCES');
  if(blockIds!==undefined&&(!excerpt||!Array.isArray(blockIds)||!blockIds.length||blockIds.some(id=>typeof id!=='string'||!/^([0-9a-f-]{36}):([0-9]{1,9})$/.test(id)||!ids.includes(id.split(':')[0]))||
    new Set(blockIds).size!==blockIds.length)) throw new WorkError(422,'INVALID_BLOCK_SELECTION');
  if(mediaIds!==undefined&&(!Array.isArray(mediaIds)||!mediaIds.length||mediaIds.length>8||
    !mediaIds.every(id=>typeof id==='string'&&validId(id))||new Set(mediaIds.map(id=>id.toLowerCase())).size!==mediaIds.length))
    throw new WorkError(422,'INVALID_PHOTO_SELECTION');
  return {locale,useObjectId:useObjectId.toLowerCase(),workId:workId.toLowerCase(),sentenceVersionIds:ids,excerpt,
    ...(blockIds?{blockIds}:{}),...(mediaIds?{mediaIds:mediaIds.map(id=>id.toLowerCase())}:{})};
}

async function inTransaction<T>(work:(db:PoolClient)=>Promise<T>) {
  const client=await pool().connect();
  try {
    await client.query('begin');
    const value=await work(client);
    await client.query('commit');
    return value;
  } catch(error) {
    await client.query('rollback').catch(()=>{});
    throw error;
  } finally {client.release();}
}

async function claimExport(actor:string,key:string|null,digest:string,sel:Selection) {
  requireIntentKey(key);
  return inTransaction(async db=>{
    await lockExportQuota(db,actor);
    const previous=await intentByKey(db,actor,'export',key,digest);
    if(previous&&(previous.state!=='pending'||!previous.lease_expired)) return {receipt:previous};

    const {rows:[quota]}=await db.query<{day:string;used:number;resetAt:Date}>(`with moment as (
      select statement_timestamp() as checked_at,(statement_timestamp() at time zone 'UTC')::date as day
    ) select day::text,((day+1)::timestamp at time zone 'UTC') as "resetAt",
      (select count(*)::integer from public.operation_intents i
        where i.account_id=$1 and i.operation='export' and i.export_quota_day=moment.day
          and (i.state='succeeded' or (i.state='pending' and i.lease_until>moment.checked_at))) as used
      from moment`,[actor]);
    if(quota.used>=positiveSetting('POTATO_EXPORT_DAILY_LIMIT',20)) throw new ExportQuotaError(quota.resetAt);
    const attempts=await db.query(`insert into public.ticket_export_attempt_days(account_id,attempt_day,attempts)
      values($1,$2,1) on conflict(account_id,attempt_day) do update
        set attempts=ticket_export_attempt_days.attempts+1 where ticket_export_attempt_days.attempts<$3`,
      [actor,quota.day,positiveSetting('POTATO_EXPORT_DAILY_ATTEMPTS',60)]);
    if(!attempts.rowCount) throw new ExportQuotaError(quota.resetAt);

    const {rows:[claim]}=previous
      ? await db.query<Intent>(`update public.operation_intents set execution_generation=execution_generation+1,
          lease_until=clock_timestamp()+$3::integer*interval '1 second',export_quota_day=$2 where id=$1 returning *`,
          [previous.id,quota.day,leaseSeconds])
      : await db.query<Intent>(`insert into public.operation_intents
          (account_id,operation,intent_key,digest,export_request,export_quota_day,lease_until)
          values($1,'export',$2,$3,$4,$5,clock_timestamp()+$6::integer*interval '1 second') returning *`,
          [actor,key,digest,sel,quota.day,leaseSeconds]);
    return {claim};
  });
}

export async function createExport(actor:string,key:string|null,body:Record<string,unknown>,headers=new Headers(),render?:Render) {
  const digest=intentDigest('export',{body,match:headers.get('if-match'),none:headers.get('if-none-match')});
  const sel=selection(body);
  await exportHost(pool(),actor,sel.workId,sel.useObjectId);
  const result=await claimExport(actor,key,digest,sel);
  if(result.receipt) return outcome(result.receipt);
  const claim=result.claim;
  try {
    const retentionDays=positiveSetting('POTATO_EXPORT_RETENTION_DAYS',7);
    const initial=await inTransaction(db=>exportInputs(db,actor,sel));
    if(grantPrecondition(headers,body.expectedRevision)!==initial.revision) throw new WorkError(412,'VERSION_CHANGED');
    const {renderTickets,ExportEnvelopeError}=await import('./ticket-render');
    const photoBlocks=[];
    for(const photo of initial.photos) {
      const author=initial.input.blocks.find(block=>block.versionId===photo.versionId)!;
      photoBlocks.push({...author,kind:undefined,label:sel.locale==='zh'?'成品照':'Finished dish photo',text:'',photo:await verifyPhotoBytes(photo)});
    }
    let pages;
    try { pages=await (render??renderTickets)({...initial.input,blocks:[...initial.input.blocks,...photoBlocks]}); }
    catch(error) {
      if(!(error instanceof ExportEnvelopeError)) throw error;
      const {reason,block,label,maxPages}=error.details;
      throw new WorkError(422,'EXPORT_ENVELOPE',{reason,block,label,maxPages,canExcerpt:initial.canExcerpt[block-1]??false});
    }
    return completeIntent(claim,async db=>{
      const latest=await exportInputs(db,actor,sel);
      if(!isDeepStrictEqual(latest.manifest,initial.manifest)||latest.revision!==initial.revision)
        throw new WorkError(410,'WORK_WITHDRAWN');
      await db.query(`insert into public.ticket_exports
        (id,account_id,use_object_id,locale,version_ids,block_ids,excerpt,dependency_manifest,pixels_expires_at,media_ids)
        values($1,$2,$3,$4,$5,$6,$7,$8,clock_timestamp()+$9::integer*interval '24 hours',$10)`,
        [claim.id,actor,sel.useObjectId,sel.locale,sel.sentenceVersionIds,sel.blockIds??null,sel.excerpt,latest.manifest,retentionDays,sel.mediaIds??null]);
      for(const [index,page] of pages.entries()) {
        await db.query(`insert into public.ticket_export_pages(export_id,page_number,version_ids,content_range,png)
          values($1,$2,$3,$4,$5)`,[claim.id,index+1,page.versionIds,page.range,page.png]);
      }
      return {status:201,ref:{id:claim.id}};
    });
  } catch(error) {
    if(!(error instanceof WorkError)||error.status>=500) throw error;
    return completeIntent(claim,async()=>{throw error;});
  }
}

// A pending or rejected job has no page manifest. It still rechecks its exact
// object and selected version IDs before returning a status to its submitter.
export async function exportRequestFailure(actor:string,sel:Selection) {
  try {
    await inTransaction(db=>exportInputs(db,actor,sel));
    return null;
  } catch(error) {
    if(error instanceof WorkError&&error.status>=400&&error.status<500) return error;
    throw error;
  }
}

async function clearPixels(db:PoolClient,id:string) {
  await db.query('update public.ticket_export_pages set png=null where export_id=$1 and png is not null',[id]);
}

export async function purgeExpiredExportPixels(db:Pick<PoolClient,'query'>) {
  const {rowCount}=await db.query(`update public.ticket_export_pages p set png=null from public.ticket_exports x
    where p.export_id=x.id and p.png is not null and x.pixels_expires_at<=statement_timestamp()`);
  return rowCount??0;
}

// All page/receipt reads go through this projection, including HEAD, conditional
// GET and idempotent replay. No standalone public path to the stored bytes exists.
async function authorizedExport(db:PoolClient,actor:string,id:string) {
  const {rows:[row]}=await db.query<Stored>(`select x.locale,x.use_object_id as "useObjectId",u.host_work_id as "workId",
    x.version_ids as "sentenceVersionIds",x.block_ids as "blockIds",x.media_ids as "mediaIds",x.excerpt,x.dependency_manifest as manifest
    from public.ticket_exports x join public.use_objects u on x.use_object_id=u.id where x.id=$1 and x.account_id=$2`,[id,actor]);
  if(!row) return null;
  try {
    const current=await exportInputs(db,actor,row);
    if(isDeepStrictEqual(current.manifest,row.manifest))
      return {id,useObjectId:row.useObjectId,workId:row.workId,sourceUrl:current.input.sourceUrl,excerpt:row.excerpt};
  } catch(error) {
    if(!(error instanceof WorkError) || error.status<400 || error.status>=500) throw error;
  }
  await clearPixels(db,id);
  return null;
}

const expired=Symbol('expired export pixels');
type ExportInfo=NonNullable<Awaited<ReturnType<typeof authorizedExport>>>;
async function readStoredExport<T>(actor:string,id:string,read:(db:PoolClient,info:ExportInfo)=>Promise<T|null|typeof expired>) {
  const result=await inTransaction(async db=>{
    const info=await authorizedExport(db,actor,id);
    if(!info) return null;
    const result=await read(db,info);
    if(result===expired) await clearPixels(db,id);
    return result;
  });
  // Commit pixel removal before returning the expiry status to the caller.
  if(result===expired) throw new WorkError(410,'EXPORT_EXPIRED');
  return result;
}

export async function readExport(actor:string,id:string) {
  if(!validId(id)) return null;
  return readStoredExport(actor,id,async(db,info)=>{
    const {rows}=await db.query<PageInfo & {expired:boolean;available:boolean}>(`select page_number as n,content_range as range,
      p.version_ids as "versionIds",x.pixels_expires_at<=statement_timestamp() as expired,p.png is not null as available
      from public.ticket_export_pages p join public.ticket_exports x on x.id=p.export_id where p.export_id=$1 order by page_number`,[id]);
    if(rows[0]?.expired) return expired;
    if(!rows.length||rows.some(p=>!p.available)) return null;
    return {...info,pages:rows.map(({n,range,versionIds})=>({n,range,versionIds,url:'/api/v1/exports/'+id+'/pages/'+n}))};
  });
}
export async function readExportPage(actor:string,id:string,n:number,head=false) {
  if(!validId(id)||!Number.isInteger(n)||n<1||n>4) return null;
  return readStoredExport(actor,id,async db=>{
    const {rows:[page]}=await db.query<{expired:boolean;size:number|null;png?:Buffer}>(`select x.pixels_expires_at<=statement_timestamp() as expired,
      case when x.pixels_expires_at>statement_timestamp() then octet_length(p.png) end as size
      ${head?'':',case when x.pixels_expires_at>statement_timestamp() then p.png end as png'}
      from public.ticket_export_pages p join public.ticket_exports x on x.id=p.export_id where p.export_id=$1 and p.page_number=$2`,[id,n]);
    if(page?.expired) return expired;
    return page?.size?{size:page.size,png:page.png}:null;
  });
}
