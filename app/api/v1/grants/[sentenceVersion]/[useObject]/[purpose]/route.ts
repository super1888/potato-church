import {setGrant} from '@/src/server/grants';
import {handle,objectBody,writeActor,writeResponse} from '../../../../works/_http';
export const runtime='nodejs';
export function PUT(request:Request,{params}:{params:Promise<{sentenceVersion:string;useObject:string;purpose:string}>}) {
  return handle(async()=>{
    const actor=await writeActor(request);
    const {sentenceVersion,useObject,purpose}=await params;
    return writeResponse(await setGrant(actor,request.headers.get('idempotency-key'),sentenceVersion,useObject,purpose,
      await objectBody(request),request.headers));
  });
}
