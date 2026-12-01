import {notFound} from 'next/navigation';
import {currentAccount} from '@/src/server/auth';
import {getDuo} from '@/src/server/grants';
import {Duo} from '@/src/components/community/Duo';
import {Offline} from '@/src/components/Offline';
import {SiteHeader,SiteFooter} from '@/src/components/atlas/SiteChrome';
import {RecheckPublicHistory} from '@/src/components/atlas/RecheckPublicHistory';
import styles from '@/src/components/record.module.css';

export const dynamic='force-dynamic';
export default async function DuoPreview({params}:{params:Promise<{locale:'zh'|'en';id:string}>}) {
  const {locale,id}=await params;
  const account=await currentAccount().catch(()=>null);
  const path='/duos/'+encodeURIComponent(id);
  let card;
  try { card=await getDuo(id,account?.id??null); }
  catch { return <Offline locale={locale} retryPath={'/'+locale+path}/>; }
  if(!card) notFound();
  return <><SiteHeader locale={locale} path={path}/><RecheckPublicHistory/>
    <main className={styles.shell} id="main-content"><article className={styles.paper}>
      <Duo card={card} locale={locale} actor={account?.id??null} preview/>
    </article></main><SiteFooter locale={locale}/></>;
}
