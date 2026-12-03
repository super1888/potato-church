import {randomUUID} from 'node:crypto';
import {createExport,ExportQuotaError} from '@/src/server/exports';
import {handle,json,objectBody,writeActor,writeResponse} from '../works/_http';

export const runtime='nodejs';
export const dynamic='force-dynamic';
export const maxDuration=30;

export function POST(request:Request) {
  return handle(async()=>{
    const actor=await writeActor(request);
    try {
      return writeResponse(await createExport(actor,request.headers.get('idempotency-key'),await objectBody(request),request.headers));
    } catch(error) {
      if(!(error instanceof ExportQuotaError)) throw error;
      return json({error:{code:error.code,messageKey:error.code,resetAt:error.resetAt.toISOString()},requestId:randomUUID()},
        error.status,{'Retry-After':error.resetAt.toUTCString()});
    }
  });
}
