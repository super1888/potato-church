import {handle,json,objectBody,writeActor,writeResponse} from '../../app/api/v1/works/_http';
import {mutateCommunity,type CommunityOperation} from './community';
import {getCommunity} from './community-read';
import {readRecipeOrigin,readReproductions} from './kitchen-read';
import {publicRecord,withdrawnSingle} from './public-record';
import {WorkError} from './works';
import {reportContribution} from './contributions';
import {readFactLinks} from './local-facts';

export type WorkParams = {params:Promise<{id:string}>};
export function communityWrite(request:Request,operation:CommunityOperation,context?:WorkParams) {
  return handle(async()=>{
    const actor=await writeActor(request);
    const body=await objectBody(request);
    if(operation==='report'&&body.contributionId!==undefined)
      return writeResponse(await reportContribution(actor,request.headers.get('idempotency-key'),body));
    const id=context?(await context.params).id:body.workId;
    if (typeof id!=='string') throw new WorkError(422,'INVALID_WORK');
    if (operation==='settings' || operation==='version') {
      const header=request.headers.get('if-match');
      if (header!==null) {
        const match=/^(?:"(\d+)"|(\d+))$/.exec(header);
        if (!match) throw new WorkError(400,'INVALID_VERSION');
        const revision=Number(match[1]??match[2]);
        if (!Number.isSafeInteger(revision) || (body.expectedRevision!==undefined && body.expectedRevision!==revision)) {
          throw new WorkError(400,'INVALID_VERSION');
        }
        body.expectedRevision=revision;
      }
    }
    return writeResponse(await mutateCommunity(actor,request.headers.get('idempotency-key'),operation,id,body));
  });
}
export function communityRead(request:Request,context:WorkParams) {
  return handle(async()=>{
    const query=new URL(request.url).searchParams;
    const {id}=await context.params;
    const data=await getCommunity(id,{limit:query.has('limit')?Number(query.get('limit')):20,
      cursor:query.get('cursor'),locale:query.get('locale')??''});
    const record=await publicRecord(id);
    const withdrawn=!record&&await withdrawnSingle(id);
    const reproductions=record||withdrawn?await readReproductions(id):[];
    const origin=record?.kind==='single'&&record.work.recipe?await readRecipeOrigin(id,record.work.versionId):null;
    const facts=(record?.kind==='single'&&record.work.fact)||withdrawn?await readFactLinks(id):[];
    if(!data&&!reproductions.length&&!origin&&!facts.length) throw new WorkError(404,'NOT_FOUND');
    const revision=data?.revision??(withdrawn?withdrawn.revision:record?.kind==='single'?record.work.revision:undefined);
    return json({data:{...data,...(reproductions.length?{reproductions}:{}),...(origin?{recipeOrigin:origin}:{}),
      ...(facts.length?{factReferences:facts}:{})}},200,
      revision===undefined?{}:{ETag:'"'+revision+'"'});
  });
}
