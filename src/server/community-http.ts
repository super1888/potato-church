import {handle,json,objectBody,writeActor,writeResponse} from '../../app/api/v1/works/_http';
import {mutateCommunity,type CommunityOperation} from './community';
import {getCommunity} from './community-read';
import {WorkError} from './works';

export type WorkParams = {params:Promise<{id:string}>};
export function communityWrite(request:Request,operation:CommunityOperation,context?:WorkParams) {
  return handle(async()=>{
    const actor=await writeActor(request);
    const body=await objectBody(request);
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
    const data=await getCommunity((await context.params).id,{limit:query.has('limit')?Number(query.get('limit')):20,
      cursor:query.get('cursor'),locale:query.get('locale')??''});
    if (!data) throw new WorkError(404,'NOT_FOUND');
    return json({data},200,{ETag:'"'+data.revision+'"'});
  });
}
