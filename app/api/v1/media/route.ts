import {uploadPhoto} from '@/src/server/photos';
import {handle,writeActor,writeResponse} from '../works/_http';

export const runtime='nodejs';
export const dynamic='force-dynamic';
export const maxDuration=30;

export function POST(request:Request) {
  return handle(async()=>{
    const actor=await writeActor(request);
    const params=new URL(request.url).searchParams;
    return writeResponse(await uploadPhoto(actor,request.headers.get('idempotency-key'),params.get('workId')??'',params.get('versionId')??'',request));
  });
}
