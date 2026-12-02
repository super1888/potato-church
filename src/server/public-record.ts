import {getDuoByWork} from './grant-reads';
import {getShrineByWork} from './shrine';
import {pool, validId} from './db';
import {getWork, type Locale} from './works';

// Dispatch to the same public projection used by the source page. In particular, a
// published shrine can lose its last visible fragment without changing the host state.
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
