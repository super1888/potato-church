import {communityRead,type WorkParams} from '@/src/server/community-http';

export const runtime='nodejs';
export function GET(request:Request,context:WorkParams) {
  return communityRead(request,context);
}
