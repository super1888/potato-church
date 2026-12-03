import {readPublicProfile} from '@/src/server/contribution-reads';
import {WorkError} from '@/src/server/works';
import {handle,json} from '../../works/_http';

export const runtime='nodejs';
export const dynamic='force-dynamic';
export function GET(request:Request,{params}:{params:Promise<{id:string}>}) {
  return handle(async()=>{
    const locale=new URL(request.url).searchParams.get('locale')??'zh';
    if(locale!=='zh'&&locale!=='en') throw new WorkError(400,'INVALID_LOCALE');
    const profile=await readPublicProfile((await params).id,locale);
    if(!profile) throw new WorkError(404,'NOT_FOUND');
    return json({data:profile});
  });
}
