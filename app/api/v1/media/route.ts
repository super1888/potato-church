import {randomUUID} from 'node:crypto';
import {PhotoQuotaError,uploadPhoto} from '@/src/server/photos';
import {handle,json,writeActor,writeResponse} from '../works/_http';

export const runtime='nodejs';
export const dynamic='force-dynamic';
export const maxDuration=30;

export function POST(request:Request) {
  return handle(async()=>{
    const actor=await writeActor(request);
    const params=new URL(request.url).searchParams;
    try {
      return writeResponse(await uploadPhoto(actor,request.headers.get('idempotency-key'),params.get('workId')??'',params.get('versionId')??'',request));
    } catch(error) {
      if(!(error instanceof PhotoQuotaError)) throw error;
      const retryAfter=Math.max(1,Math.ceil((error.resetAt.getTime()-Date.now())/1000));
      return json({error:{code:error.code,messageKey:error.code,resetAt:error.resetAt.toISOString()},requestId:randomUUID()},
        error.status,{'Retry-After':String(retryAfter)});
    }
  });
}
