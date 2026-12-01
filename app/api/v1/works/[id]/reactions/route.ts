import {communityWrite,type WorkParams} from '@/src/server/community-http';

export const runtime='nodejs';
export function POST(request:Request,context:WorkParams) {
  return communityWrite(request,'reaction',context);
}
