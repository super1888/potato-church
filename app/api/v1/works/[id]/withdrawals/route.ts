import { mutateWork, WorkError } from '@/src/server/works';
import { handle, objectBody, writeActor, writeResponse } from '../../_http';

export const runtime = 'nodejs';

export function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  return handle(async () => {
    const account = await writeActor(request);
    const { id } = await params;
    if (Object.keys(await objectBody(request)).length) throw new WorkError(422, 'UNKNOWN_FIELD');
    const header = request.headers.get('If-Match');
    const match = header?.match(/^(?:"([0-9]+)"|([0-9]+))$/);
    const revision = match ? Number(match[1] ?? match[2]) : null;
    if (header !== null && (!match || !Number.isSafeInteger(revision))) throw new WorkError(400, 'INVALID_VERSION');
    return writeResponse(await mutateWork(account, request.headers.get('Idempotency-Key'), { kind: 'withdraw', id, revision }));
  });
}
