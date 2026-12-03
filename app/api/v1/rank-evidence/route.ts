import {registerRankEvidence} from '@/src/server/contributions';
import {handle,objectBody,writeActor,writeResponse} from '../works/_http';

export const runtime='nodejs';
export function POST(request:Request) {
  return handle(async()=>{
    const actor=await writeActor(request);
    return writeResponse(await registerRankEvidence(actor,request.headers.get('idempotency-key'),await objectBody(request)));
  });
}
