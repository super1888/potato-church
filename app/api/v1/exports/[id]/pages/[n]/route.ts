import {currentAccount} from '@/src/server/auth';
import {readExportPage} from '@/src/server/exports';
import {WorkError} from '@/src/server/works';
import {handle} from '../../../../works/_http';

export const runtime='nodejs';
export const dynamic='force-dynamic';
type Context={params:Promise<{id:string;n:string}>};

async function page(context:Context,head:boolean) {
  const response=await handle(async()=>{
    const account=await currentAccount(true);
    if(!account) throw new WorkError(404,'NOT_FOUND');
    const {id,n}=await context.params;
    const page=/^[1-4]$/.test(n)?await readExportPage(account.id,id,Number(n),head):null;
    if(!page) throw new WorkError(404,'NOT_FOUND');
    return new Response(page.png?new Uint8Array(page.png):null,{headers:{
      'Content-Type':'image/png','Content-Length':String(page.size),'Cache-Control':'private, no-store',
      'Content-Disposition':'attachment; filename="museum-ticket-'+n+'.png"',
      'X-Content-Type-Options':'nosniff',
    }});
  });
  return head?new Response(null,{status:response.status,headers:response.headers}):response;
}
export function GET(_request:Request,context:Context){return page(context,false);}
export function HEAD(_request:Request,context:Context){return page(context,true);}
