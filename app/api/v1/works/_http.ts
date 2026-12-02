import { randomUUID } from 'node:crypto';
import { currentAccount } from '@/src/server/auth';
import { sameOrigin } from '@/src/server/http';
import { isObject, WorkError, type WorkOutcome } from '@/src/server/works';

export function json(body: unknown, status = 200, headers: Record<string, string> = {}) {
  return Response.json(body, { status, headers: { 'Cache-Control': 'private, no-store', ...headers } });
}

export async function handle(action: () => Promise<Response>): Promise<Response> {
  try { return await action(); }
  catch (error) {
    const failure = error instanceof WorkError ? error : new WorkError(503, 'SERVICE_UNAVAILABLE');
    return json({ error: { code: failure.code, messageKey: failure.code }, requestId: randomUUID() }, failure.status);
  }
}

export async function writeActor(request: Request) {
  if (!sameOrigin(request)) throw new WorkError(403, 'INVALID_ORIGIN');
  const account = await currentAccount(true);
  if (!account) throw new WorkError(401, 'AUTH_REQUIRED');
  const expected = request.headers.get('X-Expected-Account');
  if (expected !== null && expected !== account.id) throw new WorkError(409, 'ACCOUNT_CHANGED');
  return account.id;
}

export async function objectBody(request: Request) {
  if (!request.headers.get('content-type')?.toLowerCase().startsWith('application/json')) {
    throw new WorkError(415, 'JSON_REQUIRED');
  }
  let value: unknown;
  try { value = await request.json(); } catch { throw new WorkError(400, 'INVALID_JSON'); }
  if (!isObject(value)) throw new WorkError(400, 'INVALID_BODY');
  return value;
}

export function writeResponse(result: WorkOutcome) {
  const { status, operationId, data, code } = result;
  const statusUrl = '/api/v1/operations/' + operationId;
  if (code) return json({ error: { code, messageKey: code, ...(result.fields?{fields:result.fields}:{}), ...(result.missingFields?{missingFields:result.missingFields}:{}), ...(result.resetAt ? {resetAt:result.resetAt} : {}) }, operationId, statusUrl, requestId: randomUUID() }, status);
  if (status === 202) return json({ operationId, statusUrl, data: data ?? { state: 'pending' } }, 202, { 'Retry-After': '1' });
  const etag = data?.revision ? { ETag: '"' + data.revision + '"' } : undefined;
  return json({ data, operationId, statusUrl }, status, etag);
}
