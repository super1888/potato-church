import {publicRecord,withdrawnSingle} from '@/src/server/public-record';
import {getReferencedVersion} from '@/src/server/community-read';
import {WorkError} from '@/src/server/works';
import {handle, json} from '../_http';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export function GET(request:Request, {params}:{params:Promise<{id:string}>}) {
  return handle(async () => {
    const {id} = await params;
    const query = new URL(request.url).searchParams;
    const locale = query.get('locale');
    if (locale && locale !== 'zh' && locale !== 'en') throw new WorkError(400,'INVALID_LOCALE');
    const record=await publicRecord(id,locale==='zh'||locale==='en'?locale:undefined);
    const version = query.get('version');
    if(!record) {
      const withdrawn=await withdrawnSingle(id,{limit:1});
      if(!withdrawn) throw new WorkError(404,'NOT_FOUND');
      if(version!==null) {
        const line=await getReferencedVersion(id,version);
        if(!line) throw new WorkError(404,'NOT_FOUND');
        return json({data:line});
      }
      return json({data:{id,state:'withdrawn',revision:withdrawn.revision,referencesPath:'/api/v1/works/'+id+'/references'}});
    }
    if (version !== null) {
      const line = record.kind==='single' && await getReferencedVersion(id,version);
      if (line) return json({data:line});
      const part=record.kind==='shrine' && record.shrine.parts.find(p=>p.versionId===version);
      if(!part) throw new WorkError(404,'NOT_FOUND');
      return json({data:part});
    }
    if (record.kind==='single') return json({data:record.work},200,{ETag:'"'+record.work.revision+'"'});
    if (record.kind==='duo') {
      const card=record.duo;
      return json({data:{...card,id:card.cardWorkId,useObjectId:card.id,kind:'duo',revision:card.workRevision,
        objectRevision:card.revision}},200,{ETag:'"'+card.workRevision+'"'});
    }
    const shrine=record.shrine;
    return json({data:{...shrine,id:shrine.workId,useObjectId:shrine.id,kind:'shrine',
      revision:shrine.workRevision,objectRevision:shrine.revision}},200,{ETag:'"'+shrine.workRevision+'"'});
  });
}
