import {pool} from '@/src/server/db';
import {publicRecord} from '@/src/server/public-record';
import {renderOg} from '@/src/server/og-render';
import {sourceUrl} from '@/src/server/share-metadata';
import {WorkError} from '@/src/server/works';
import {handle} from '../../works/_http';

export const runtime='nodejs';
export const dynamic='force-dynamic';

async function visibleKind(id:string) {
  if (id==='home') {
    await pool().query('select 1');
    return 'home' as const;
  }
  const record=await publicRecord(id);
  if (!record) throw new WorkError(404,'NOT_FOUND');
  return record.kind;
}

export function GET(request:Request,{params}:{params:Promise<{id:string}>}) {
  return handle(async()=>{
    const {id}=await params;
    const locale=new URL(request.url).searchParams.get('locale')??'zh';
    if (locale!=='zh' && locale!=='en') throw new WorkError(400,'INVALID_LOCALE');
    const kind=await visibleKind(id);
    const headers={'Content-Type':'image/png','Cache-Control':'private, no-store'};
    if (request.method==='HEAD') return new Response(null,{headers});
    const png=await renderOg(locale,kind,sourceUrl(locale,id==='home'?undefined:id));
    if (png.length>500000) throw new WorkError(503,'SERVICE_UNAVAILABLE');
    if(await visibleKind(id)!==kind) throw new WorkError(404,'NOT_FOUND');
    return new Response(new Uint8Array(png),{headers});
  });
}
export const HEAD=GET;
