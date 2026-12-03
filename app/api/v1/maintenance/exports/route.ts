import {timingSafeEqual} from 'node:crypto';
import {pool} from '@/src/server/db';
import {purgeExpiredExportPixels} from '@/src/server/exports';
import {purgeAbandonedPhotos} from '@/src/server/photos';
import {WorkError} from '@/src/server/works';
import {handle,json} from '../../works/_http';

export const runtime='nodejs';
export const dynamic='force-dynamic';
export const maxDuration=30;

export function GET(request:Request) {
  return handle(async()=>{
    const secret=process.env.CRON_SECRET;
    const actual=Buffer.from(request.headers.get('authorization')??'');
    const expected=Buffer.from('Bearer '+secret);
    if(!secret||actual.length!==expected.length||!timingSafeEqual(actual,expected)) throw new WorkError(404,'NOT_FOUND');
    const purgedPages=await purgeExpiredExportPixels(pool());
    const purgedMedia=await purgeAbandonedPhotos();
    return json({data:{purgedPages,...(purgedMedia?{purgedMedia}:{})}});
  });
}
