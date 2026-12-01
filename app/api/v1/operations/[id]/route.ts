import { currentAccount } from '@/src/server/auth';
import { getOperation, WorkError } from '@/src/server/works';
import { handle, json } from '../../works/_http';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  return handle(async () => {
    const actor = await currentAccount(true);
    if (!actor) throw new WorkError(401, 'AUTH_REQUIRED');
    return json({ data: await getOperation(actor.id, (await params).id) });
  });
}
