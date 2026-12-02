import { randomUUID } from 'node:crypto';
import { currentAccount } from '@/src/server/auth';
import { getOperation, WorkError } from '@/src/server/works';
import { handle, json } from '../../works/_http';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  return handle(async () => {
    const actor = await currentAccount(true);
    if (!actor) throw new WorkError(401, 'AUTH_REQUIRED');
    const {operation,...data} = await getOperation(actor.id, (await params).id);
    // S1's status resource reports the publication outcome inside its 200 envelope.
    // A retired S2 work also signals its 410 to HTTP clients, preserving the durable decision.
    if (operation==='export' && data.code && (data.status===404||data.status===410)) {
      return json({data,error:{code:data.code,messageKey:data.code},requestId:randomUUID()},data.status);
    }
    if (operation!=='publish' && data.code==='WORK_WITHDRAWN') {
      return json({data,error:{code:data.code,messageKey:data.code},requestId:randomUUID()},410);
    }
    return json({data});
  });
}
