import {publishShrine} from '@/src/server/shrine';
import {pool,validId} from '@/src/server/db';
import {WorkError} from '@/src/server/works';
import {publishDuo} from '@/src/server/grants';
import {handle,objectBody,writeActor,writeResponse} from '../../../works/_http';
export const runtime='nodejs';
export function POST(request:Request,{params}:{params:Promise<{id:string}>}) {
  return handle(async()=>{
    const actor=await writeActor(request);
    const {id}=await params;
    if(!validId(id)) throw new WorkError(404,'NOT_FOUND');
    const {rows:[object]}=await pool().query('select kind from public.use_objects where id=$1',[id]);
    if(!object) throw new WorkError(404,'NOT_FOUND');
    const publish=object.kind==='shrine'?publishShrine:publishDuo;
    return writeResponse(await publish(actor,request.headers.get('idempotency-key'),id,await objectBody(request),request.headers));
  });
}
