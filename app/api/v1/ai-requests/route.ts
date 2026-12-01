import {after} from 'next/server';
import {requestInscription} from '@/src/server/ai-jobs';
import {handle,objectBody,writeActor,writeResponse} from '../works/_http';

export const runtime='nodejs';
export const maxDuration=60;
export function POST(request:Request) {
  return handle(async()=>{
    const actor=await writeActor(request);
    return writeResponse(await requestInscription(actor,request.headers.get('idempotency-key'),await objectBody(request),{
      schedule:task=>after(async()=>{
        try {await task();}
        catch {console.error('AI dispatch interrupted; operation receipt remains available.');}
      }),
    }));
  });
}
