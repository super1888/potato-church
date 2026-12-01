import {communityWrite,type WorkParams} from '@/src/server/community-http';

export const runtime='nodejs';
export function PATCH(request:Request,context:WorkParams) {
  return communityWrite(request,'settings',context);
}
