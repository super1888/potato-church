import {notFound} from 'next/navigation';
import {currentAccount} from '@/src/server/auth';
import {getShrine} from '@/src/server/shrine';
import {SiteHeader,SiteFooter} from '@/src/components/atlas/SiteChrome';
import {RecheckPublicHistory} from '@/src/components/atlas/RecheckPublicHistory';
import {Offline} from '@/src/components/Offline';
import {shrineBlockOptions} from '@/src/server/export-inputs';
import {Manage} from '@/src/components/shrine/Manage';
import css from '@/src/components/record.module.css';

export const dynamic='force-dynamic';
export const runtime='nodejs';
export default async function PrivateShrine({params}:{params:Promise<{locale:'zh'|'en';id:string}>}) {
  const {locale,id}=await params;
  const path='/shrine/'+encodeURIComponent(id);
  let account,shrine;
  try {
    account=await currentAccount();
    shrine=account?await getShrine(id,account.id):null;
  } catch {return <Offline locale={locale} retryPath={'/'+locale+path}/>;}
  if(!shrine||!account) notFound();
  return <><SiteHeader locale={locale} path={path}/><RecheckPublicHistory/><main id="main-content" className={css.shell}>
    <article className={css.paper}><Manage shrine={shrine} locale={locale} actor={account.id}
      blocks={Object.fromEntries(shrine.parts.filter(p=>p.exportAllowed&&p.recipe).map(p=>[p.versionId,shrineBlockOptions(p,locale)]))}/></article>
  </main><SiteFooter locale={locale}/></>;
}
