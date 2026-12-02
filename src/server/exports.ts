import {isDeepStrictEqual} from 'node:util';
import type {PoolClient} from 'pg';
import {pool,validId} from './db';
import {exportHost,exportInputs,type Selection} from './export-inputs';
import {grantPrecondition} from './grants';
import {intentDigest} from './s2-intents';
import type {renderTickets} from './ticket-render';
import {claimIntent,completeIntent,outcome,WorkError} from './works';

type Render=typeof renderTickets;
type PageInfo={n:number;range:string;versionIds:string[]};
type Stored=Selection & {manifest:Awaited<ReturnType<typeof exportInputs>>['manifest']};
function selection(body:Record<string,unknown>):Selection {
  const {locale,useObjectId,workId,template,excerpt=false,sentenceVersionIds,blockIds}=body;
  if(Object.keys(body).some(k=>!['locale','useObjectId','workId','expectedRevision','template','excerpt','sentenceVersionIds','blockIds'].includes(k)))
    throw new WorkError(422,'UNKNOWN_FIELD');
  if(template!=='museum-ticket'||locale!=='en'&&locale!=='zh'||typeof excerpt!=='boolean') throw new WorkError(422,'INVALID_TEMPLATE');
  if(typeof workId!=='string'||!validId(workId)||typeof useObjectId!=='string'||!validId(useObjectId)) throw new WorkError(422,'INVALID_ID');
  if(!Array.isArray(sentenceVersionIds)||!sentenceVersionIds.length||!sentenceVersionIds.every(v=>typeof v==='string'&&validId(v))) throw new WorkError(422,'INVALID_SENTENCES');
  const ids=sentenceVersionIds.map(id=>id.toLowerCase());
  if(new Set(ids).size!==ids.length) throw new WorkError(422,'INVALID_SENTENCES');
  if(blockIds!==undefined&&(!excerpt||!Array.isArray(blockIds)||!blockIds.length||blockIds.some(id=>typeof id!=='string'||!/^([0-9a-f-]{36}):([0-9]{1,9})$/.test(id)||!ids.includes(id.split(':')[0]))||
    new Set(blockIds).size!==blockIds.length)) throw new WorkError(422,'INVALID_BLOCK_SELECTION');
  return {locale,useObjectId:useObjectId.toLowerCase(),workId:workId.toLowerCase(),sentenceVersionIds:ids,excerpt,...(blockIds?{blockIds}:{})};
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

export async function createExport(actor:string,key:string|null,body:Record<string,unknown>,headers=new Headers(),render?:Render) {
  const digest=intentDigest('export',{body,match:headers.get('if-match'),none:headers.get('if-none-match')});
  const sel=selection(body);
  await exportHost(pool(),actor,sel.workId,sel.useObjectId);
  const result=await claimIntent(actor,key,'export',digest,sel);
  if('receipt' in result) return outcome(result.receipt);
  const claim=result.claim;
  try {
    const initial=await inTransaction(db=>exportInputs(db,actor,sel));
    if(grantPrecondition(headers,body.expectedRevision)!==initial.revision) throw new WorkError(412,'VERSION_CHANGED');
    const {renderTickets,ExportEnvelopeError}=await import('./ticket-render');
    let pages;
    try { pages=await (render??renderTickets)(initial.input); }
    catch(error) {
      if(!(error instanceof ExportEnvelopeError)) throw error;
      const {reason,block,label,maxPages}=error.details;
      throw new WorkError(422,'EXPORT_ENVELOPE',{reason,block,label,maxPages});
    }
    return completeIntent(claim,async db=>{
      const latest=await exportInputs(db,actor,sel);
      if(!isDeepStrictEqual(latest.manifest,initial.manifest)||latest.revision!==initial.revision)
        throw new WorkError(410,'WORK_WITHDRAWN');
      await db.query(`insert into public.ticket_exports(id,account_id,use_object_id,locale,version_ids,block_ids,excerpt,dependency_manifest)
        values($1,$2,$3,$4,$5,$6,$7,$8)`,[claim.id,actor,sel.useObjectId,sel.locale,sel.sentenceVersionIds,sel.blockIds??null,sel.excerpt,latest.manifest]);
      for(const [index,page] of pages.entries()) {
        await db.query(`insert into public.ticket_export_pages(export_id,page_number,version_ids,content_range,png)
          values($1,$2,$3,$4,$5)`,[claim.id,index+1,page.versionIds,page.range,page.png]);
      }
      return {status:201,ref:{id:claim.id}};
    });
  } catch(error) {
    if(!(error instanceof WorkError)) throw error;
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

// All page/receipt reads go through this projection, including HEAD, conditional
// GET and idempotent replay. No standalone public path to the stored bytes exists.
async function authorizedExport(db:PoolClient,actor:string,id:string) {
  const {rows:[row]}=await db.query<Stored>(`select x.locale,x.use_object_id as "useObjectId",u.host_work_id as "workId",
    x.version_ids as "sentenceVersionIds",x.block_ids as "blockIds",x.excerpt,x.dependency_manifest as manifest
    from public.ticket_exports x join public.use_objects u on x.use_object_id=u.id where x.id=$1 and x.account_id=$2`,[id,actor]);
  if(!row) return null;
  try {
    const current=await exportInputs(db,actor,row);
    if(!isDeepStrictEqual(current.manifest,row.manifest)) return null;
    return {id,useObjectId:row.useObjectId,workId:row.workId,sourceUrl:current.input.sourceUrl,excerpt:row.excerpt};
  } catch(error) {
    if(error instanceof WorkError && error.status>=400 && error.status<500) return null;
    throw error;
  }
}
export async function readExport(actor:string,id:string) {
  if(!validId(id)) return null;
  return inTransaction(async db=>{
    const info=await authorizedExport(db,actor,id);
    if(!info) return null;
    const {rows}=await db.query<PageInfo>(`select page_number as n,content_range as range,version_ids as "versionIds"
      from public.ticket_export_pages where export_id=$1 order by page_number`,[id]);
    return {...info,pages:rows.map(p=>({...p,url:'/api/v1/exports/'+id+'/pages/'+p.n}))};
  });
}
export async function readExportPage(actor:string,id:string,n:number,head=false) {
  if(!validId(id)||!Number.isInteger(n)||n<1||n>4) return null;
  return inTransaction(async db=>{
    if(!await authorizedExport(db,actor,id)) return null;
    const {rows:[page]}=await db.query<{size:number;png?:Buffer}>(`select octet_length(png) as size ${head?'':',png'}
      from public.ticket_export_pages where export_id=$1 and page_number=$2`,[id,n]);
    return page??null;
  });
}
