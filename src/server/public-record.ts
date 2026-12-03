import {getDuoByWork} from './grant-reads';
import {getCommunity} from './community-read';
import {hasKitchenReproductions} from './kitchen-read';
import {readFactLinks} from './local-facts';
import {getShrineByWork} from './shrine';
import {pool, validId} from './db';
import {getWork, type Locale} from './works';

// Only shareable content. A shrine can lose its last visible fragment without
// changing the host state, and a withdrawn single work only has a source stub.
export async function publicRecord(id:string, locale?:Locale, actor:string|null=null) {
  if (!validId(id)) return null;
  const host = await pool().query<{kind:'single'|'duo'|'shrine'}>(`
    select u.kind from public.works w join public.use_objects u on u.host_work_id=w.id
    where w.id=$1 and w.state='published'`,[id]);
  switch (host.rows[0]?.kind) {
    case 'single': {
      const work=await getWork(id,locale);
      return work && {kind:'single' as const,work};
    }
    case 'duo': {
      const duo=await getDuoByWork(id,actor);
      return duo && {kind:'duo' as const,duo};
    }
    case 'shrine': {
      const shrine=await getShrineByWork(id);
      return shrine && {kind:'shrine' as const,shrine};
    }
    default: return null;
  }
}

export async function withdrawnSingle(id:string,options:Parameters<typeof getCommunity>[1]={}) {
  if(!validId(id)) return null;
  const {rows:[work]}=await pool().query<{revision:number}>(`select w.revision from public.works w
    join public.use_objects u on u.host_work_id=w.id and u.kind='single'
    where w.id=$1 and w.published_at is not null and w.state='withdrawn'`,[id]);
  if(!work) return null;
  // S2's public reference projection supplies the tombstone only when a known edge remains.
  const thread=await getCommunity(id,options);
  if(thread?.sourceState==='withdrawn') return {...work,thread};
  if(await hasKitchenReproductions(id)) return {...work,thread:null};
  return (await readFactLinks(id)).some(edge=>edge.direction==='addition'&&edge.workId)?{...work,thread:null}:null;
}
