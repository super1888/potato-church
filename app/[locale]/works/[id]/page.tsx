import {notFound} from 'next/navigation';
import {getTranslations} from 'next-intl/server';
import {getWork} from '@/src/server/works';
import {currentAccount} from '@/src/server/auth';
import {Offline} from '@/src/components/Offline';
import {SiteHeader,SiteFooter} from '@/src/components/atlas/SiteChrome';
import {Withdraw} from '@/src/components/Withdraw';
import styles from '@/src/components/record.module.css';
export const dynamic='force-dynamic';
export default async function WorkPage({params,searchParams}:{
  params:Promise<{locale:'zh'|'en',id:string}>;
  searchParams:Promise<{view?:string|string[]}>;
}){
  const [{locale,id},{view}]=await Promise.all([params,searchParams]);
  const originalView=view==='original';
  const workPath='/works/'+encodeURIComponent(id);
  const path=workPath+(originalView?'?view=original':'');
  let work;
  try {work=await getWork(id,originalView?undefined:locale);} catch {return <Offline locale={locale} retryPath={'/'+locale+path}/>;}
  if(!work) notFound();
  // Public reading depends on the display grant. Unavailable sign-in only hides owner controls.
  const account=await currentAccount().catch(()=>null);
  const t=await getTranslations({locale,namespace:'Work'});
  const isTranslation=work.versionId!==work.originalVersionId;
  return <><SiteHeader locale={locale} path={path}/><main className={styles.shell} id="main-content"><article className={styles.paper}>
    <p className={styles.stamp}>{t('type')}</p><p>{isTranslation?t('translation'):t('original')} · {work.locale==='zh'?'中文':'English'}</p>
    <h1 lang={work.locale}>{work.conclusion}</h1><p lang={work.locale}>{work.subject}</p>
    <h2>{t('reason')}</h2><blockquote lang={work.locale}>{work.reason}</blockquote>
    <p>{t('author')} · <span lang={work.originalLocale}>{work.originalCredit}</span></p>
    {isTranslation&&<><p>{t('translator')} · <span lang={work.locale}>{work.credit}</span></p>
      <a href={'/'+locale+workPath+'?view=original'}>{t('viewOriginal')}</a></>}
    {originalView&&work.originalLocale!==locale&&<a href={'/'+locale+workPath}>{t('backToRecord')}</a>}
    <div className={styles.actions}><a href={'/'+locale+'?eye='+id}>{t('source')}</a><a href={'/'+locale+'/compose'}>{t('compose')}</a></div>
    {account?.id===work.ownerId&&<Withdraw id={id} revision={work.revision} locale={locale}/>}
  </article></main><SiteFooter locale={locale}/></>;
}
