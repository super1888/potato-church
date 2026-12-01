import { listWorks, mutateWork, WorkError } from '@/src/server/works';
import { handle, json, objectBody, writeActor, writeResponse } from './_http';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export function GET(request: Request) {
  return handle(async () => {
    const params = new URL(request.url).searchParams;
    const page = await listWorks(params.get('locale') ?? '', Number(params.get('limit') ?? 20), params.get('cursor') ?? undefined);
    return json({ data: page.items, nextCursor: page.nextCursor });
  });
}

export function POST(request: Request) {
  return handle(async () => {
    const actor = await writeActor(request);
    const expectedAccount = request.headers.get('X-Expected-Account');
    if (expectedAccount !== null && expectedAccount !== actor) throw new WorkError(409, 'ACCOUNT_CHANGED');
    const body = await objectBody(request);
    return writeResponse(await mutateWork(actor, request.headers.get('Idempotency-Key'), { kind: 'publish', body }));
  });
}
