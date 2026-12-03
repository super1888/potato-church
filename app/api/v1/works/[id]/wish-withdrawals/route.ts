import {withdrawKitchenWish} from '@/src/server/kitchen';
import {handle,objectBody,writeActor,writeResponse} from '../../_http';

export const runtime='nodejs';
export function POST(request:Request,{params}:{params:Promise<{id:string}>}) {
  return handle(async()=>{
    const actor=await writeActor(request);
    return writeResponse(await withdrawKitchenWish(actor,request.headers.get('idempotency-key'),(await params).id,await objectBody(request)));
  });
}
