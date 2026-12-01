import {getCommunity, getReferencedVersion} from '@/src/server/community-read';
import {getDuoByWork} from '@/src/server/grants';
import {getWork, WorkError} from '@/src/server/works';
import {handle, json} from '../_http';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export function GET(request:Request, {params}:{params:Promise<{id:string}>}) {
  return handle(async () => {
    const {id} = await params;
    const query = new URL(request.url).searchParams;
    const locale = query.get('locale');
    if (locale && locale !== 'zh' && locale !== 'en') throw new WorkError(400,'INVALID_LOCALE');
    const version = query.get('version');
    if (version !== null) {
      const line = await getReferencedVersion(id,version);
      if (!line) throw new WorkError(404,'NOT_FOUND');
      return json({data:line});
    }
    const work = await getWork(id,locale ?? undefined);
    if (work) return json({data:work},200,{ETag:'"'+work.revision+'"'});
    const card = await getDuoByWork(id,null);
    if (card) return json({data:{
      ...card,id:card.cardWorkId,useObjectId:card.id,kind:'duo',revision:card.workRevision,objectRevision:card.revision,
    }},200,{ETag:'"'+card.workRevision+'"'});
    const thread = await getCommunity(id,{limit:1});
    if (thread?.sourceState==='withdrawn') {
      return json({data:{id,state:'withdrawn',revision:thread.revision,referencesPath:'/api/v1/works/'+id+'/references'}});
    }
    throw new WorkError(404,'NOT_FOUND');
  });
}
