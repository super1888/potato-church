import {readBudgetForAdmin,updateBudgetForAdmin} from '@/src/server/ai-budget-admin';
import {currentAccount} from '@/src/server/auth';
import {WorkError} from '@/src/server/works';
import {handle,json,objectBody,writeActor,writeResponse} from '../../works/_http';

export const runtime='nodejs';
export const dynamic='force-dynamic';
export function GET() {
  return handle(async()=>{
    const actor=await currentAccount(true);
    if(!actor) throw new WorkError(401,'AUTH_REQUIRED');
    const data=await readBudgetForAdmin(actor.id);
    return json({data},200,{ETag:'"'+data.revision+'"'});
  });
}
export function PATCH(request:Request) {
  return handle(async()=>{
    const actor=await writeActor(request);
    const result=await updateBudgetForAdmin(actor,request.headers.get('Idempotency-Key'),await objectBody(request),request.headers);
    return writeResponse(result);
  });
}
