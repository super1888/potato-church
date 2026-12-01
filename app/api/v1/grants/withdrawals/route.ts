import {withdrawGrants} from '@/src/server/grants';
import {handle,objectBody,writeActor,writeResponse} from '../../works/_http';
export const runtime='nodejs';
export function POST(request:Request) {
  return handle(async()=>writeResponse(await withdrawGrants(await writeActor(request),request.headers.get('idempotency-key'),await objectBody(request))));
}
