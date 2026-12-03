import {currentAccount} from '@/src/server/auth';
import {readMyContributions} from '@/src/server/contribution-reads';
import {WorkError} from '@/src/server/works';
import {handle,json} from '../../works/_http';

export const runtime='nodejs';
export const dynamic='force-dynamic';
export function GET() {
  return handle(async()=>{
    const actor=await currentAccount(true);
    if(!actor) throw new WorkError(401,'AUTH_REQUIRED');
    return json({data:await readMyContributions(actor.id)});
  });
}
