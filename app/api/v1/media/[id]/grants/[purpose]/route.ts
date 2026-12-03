import {grantPhoto} from '@/src/server/photos';
import {handle,objectBody,writeActor,writeResponse} from '../../../../works/_http';

export const runtime='nodejs';
export function PUT(request:Request,{params}:{params:Promise<{id:string;purpose:string}>}) {
  return handle(async()=>{
    const actor=await writeActor(request),{id,purpose}=await params;
    return writeResponse(await grantPhoto(actor,request.headers.get('idempotency-key'),id,purpose,await objectBody(request),request.headers));
  });
}
