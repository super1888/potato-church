import {communityWrite} from '@/src/server/community-http';

export const runtime='nodejs';
export function POST(request:Request) {
  return communityWrite(request,'report');
}
