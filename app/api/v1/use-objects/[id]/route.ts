import {currentAccount} from '@/src/server/auth';
import {getShrine} from '@/src/server/shrine';
import {getDuo} from '@/src/server/grants';
import {WorkError} from '@/src/server/works';
import {handle,json} from '../../works/_http';
export const runtime='nodejs';
export const dynamic='force-dynamic';
export function GET(_request:Request,{params}:{params:Promise<{id:string}>}) {
  return handle(async()=>{
    const actor=await currentAccount(true);
    const {id}=await params;
    const data=await getDuo(id,actor?.id??null)??await getShrine(id,actor?.id??null);
    if (!data) throw new WorkError(404,'NOT_FOUND');
    return json({data},200,{ETag:'"'+data.revision+'"'});
  });
}
