import {createShrine} from '@/src/server/shrine';
import {createDuo} from '@/src/server/grants';
import {handle,objectBody,writeActor,writeResponse} from '../works/_http';
export const runtime='nodejs';
export function POST(request:Request) {
  return handle(async()=>{
    const actor=await writeActor(request),body=await objectBody(request);
    const create=body.kind==='shrine'?createShrine:createDuo;
    return writeResponse(await create(actor,request.headers.get('idempotency-key'),body));
  });
}
