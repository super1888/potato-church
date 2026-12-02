import {createExport} from '@/src/server/exports';
import {handle,objectBody,writeActor,writeResponse} from '../works/_http';

export const runtime='nodejs';
export const dynamic='force-dynamic';

export function POST(request:Request) {
  return handle(async()=>{
    const actor=await writeActor(request);
    return writeResponse(await createExport(actor,request.headers.get('idempotency-key'),await objectBody(request),request.headers));
  });
}
