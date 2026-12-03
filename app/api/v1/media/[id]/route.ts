import {currentAccount} from '@/src/server/auth';
import {readPhoto} from '@/src/server/photos';
import {handle} from '../../works/_http';

export const runtime='nodejs';
export const dynamic='force-dynamic';
type Context={params:Promise<{id:string}>};

async function image(request:Request,context:Context,head:boolean) {
  const response=await handle(async()=>{
    const preview=new URL(request.url).searchParams.get('preview')==='1';
    const actor=preview?(await currentAccount(true))?.id??null:null;
    const result=await readPhoto((await context.params).id,actor,preview,head,request.signal);
    return new Response(result.bytes?new Uint8Array(result.bytes):null,{headers:{
      'Content-Type':'image/jpeg','Content-Length':String(result.size),'Cache-Control':'private, no-store',
      'X-Content-Type-Options':'nosniff','Content-Disposition':'inline',
    }});
  });
  return head?new Response(null,{status:response.status,headers:response.headers}):response;
}
export function GET(request:Request,context:Context){return image(request,context,false);}
export function HEAD(request:Request,context:Context){return image(request,context,true);}
