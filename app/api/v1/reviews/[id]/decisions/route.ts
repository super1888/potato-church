import {decideContribution} from '@/src/server/contributions';
import {handle,objectBody,writeActor,writeResponse} from '../../../works/_http';

export const runtime='nodejs';
export function POST(request:Request,{params}:{params:Promise<{id:string}>}) {
  return handle(async()=>{
    const actor=await writeActor(request);
    return writeResponse(await decideContribution(actor,request.headers.get('idempotency-key'),(await params).id,await objectBody(request)));
  });
}
