import {notFound} from 'next/navigation';
import {getTranslations} from 'next-intl/server';
import {getWork,WorkError,validId} from '@/src/server/works';
import {getCommunity,getReferencedVersion} from '@/src/server/community-read';
import {getShrineByWork} from '@/src/server/shrine';
import {PublicShrine} from '@/src/components/shrine/PublicShrine';
import {getDuoByWork} from '@/src/server/grants';
import {currentAccount} from '@/src/server/auth';
import {Offline} from '@/src/components/Offline';
import {SiteHeader,SiteFooter} from '@/src/components/atlas/SiteChrome';
import {Withdraw} from '@/src/components/Withdraw';
import {Duo} from '@/src/components/community/Duo';
import {References} from '@/src/components/community/References';
import {WorkActions} from '@/src/components/community/WorkActions';
import styles from '@/src/components/record.module.css';
export const dynamic='force-dynamic';
export default async function WorkPage({params,searchParams}:{
  params:Promise<{locale:'zh'|'en';id:string}>;
  searchParams:Promise<{view?:string;version?:string;cursor?:string}>;
}){
  const [{locale,id},{view,version,cursor}]=await Promise.all([params,searchParams]);
  if(!validId(id)||(version&&!validId(version))) notFound();
  const en=locale==='en';
  const base='/works/'+id;
  const query=new URLSearchParams();
  if(view==='original') query.set('view','original');
  if(version) query.set('version',version);
  const path=base+(query.size?'?'+query:'');
  const account=await currentAccount().catch(()=>null);
  const actor=account?.id??null;
  let work,community,duo,shrine,past,original;
  try {
    [work,community]=await Promise.all([getWork(id,version||view==='original'?undefined:locale),getCommunity(id,{locale,cursor})]);
    if(!work&&!community) [duo,shrine]=await Promise.all([getDuoByWork(id,actor),getShrineByWork(id)]);
    if(version&&shrine) {
      // Resolve exact deep links only inside the current public projection.
      const part=shrine.parts.find(p=>p.versionId===version);
      shrine=part?{...shrine,parts:[part]}:null;
    } else if(version&&version!==work?.originalVersionId) past=await getReferencedVersion(id,version);
    if(work&&work.ownerId===actor) original=work.versionId===work.originalVersionId?work:await getWork(id);
  } catch(error) {
    if(error instanceof WorkError&&error.status===400) notFound();
    return <Offline locale={locale} retryPath={'/'+locale+path}/>;
  }
  if((!work&&!community&&!duo&&!shrine&&!past)||(version&&version!==work?.originalVersionId&&!past&&!shrine)) notFound();
  const t=await getTranslations({locale,namespace:'Work'});
  const translated=work&&work.versionId!==work.originalVersionId;
  const archived=Boolean(version);
  const linkQuery=view==='original'?'?view=original':'';
  return <><SiteHeader locale={locale} path={path}/><main className={styles.shell} id="main-content"><article className={styles.paper}>
    {shrine?<PublicShrine shrine={shrine} locale={locale} actor={actor}/>:duo?<Duo card={duo} locale={locale} actor={actor} preview={false}/>:<>
      {past?<><span className={styles.stamp}>{en?'Referenced version':'所引版本'}</span>
        {past.state==='available'&&<p>{past.sourceVersionId?t('translation'):t('original')} · {past.locale==='zh'?'中文':'English'}</p>}
        <h1 lang={past.locale??undefined}>{past.state==='withdrawn'?(en?'Source withdrawn':'来源已撤回'):past.text}</h1>
        {past.subject&&<p lang={past.locale??undefined}>{past.subject}</p>}
        {past.reason&&<blockquote lang={past.locale??undefined}>{past.reason}</blockquote>}
        {past.originalCredit&&<p>{t('author')} · <span lang={past.originalLocale??undefined}>{past.originalCredit}</span></p>}
        {past.sourceVersionId&&past.credit&&<><p>{t('translator')} · <span lang={past.locale??undefined}>{past.credit}</span></p>
          <a href={'/'+locale+base+'?version='+past.sourceVersionId}>{t('viewOriginal')}</a></>}
        {work&&<a href={'/'+locale+base}>{en?'Read current version':'阅读当前版本'}</a>}</>:
      work?<><p className={styles.stamp}>{t('type')}</p><p>{translated?t('translation'):t('original')} · {work.locale==='zh'?'中文':'English'}</p>
        <h1 lang={work.locale}>{work.conclusion}</h1>{work.contentKind==='original'&&<p lang={work.locale}>{work.subject}</p>}
        {work.reason&&<><h2>{work.contentKind==='original'?t('reason'):(en?'Relation or reason':'关系与理由')}</h2><blockquote lang={work.locale}>{work.reason}</blockquote></>}
        <p>{t('author')} · <span lang={work.originalLocale}>{work.originalCredit}</span></p>
        {translated&&<><p>{t('translator')} · <span lang={work.locale}>{work.credit}</span></p>
          <a href={'/'+locale+base+'?view=original'}>{t('viewOriginal')}</a></>}
        {view==='original'&&work.originalLocale!==locale&&<a href={'/'+locale+base}>{t('backToRecord')}</a>}
        <div className={styles.actions}><a href={'/'+locale+'?eye='+id}>{t('source')}</a><a href={'/'+locale+'/compose'}>{t('compose')}</a></div>
        {actor===work.ownerId&&<Withdraw id={id} revision={work.revision} locale={locale}/>}</>:
        <h1>{en?'Source withdrawn':'来源已撤回'}</h1>}
      {community&&<References community={community} locale={locale} actor={actor} workId={id} workOwner={work?.ownerId??null} versionId={work?.originalVersionId} path={path}/>}
      {community&&work&&!archived&&(actor?<WorkActions work={work} original={original??null} community={community} locale={locale} actor={actor}/>:
        <a href={'/'+locale+'/login?returnTo='+encodeURIComponent('/'+locale+base)}>{en?'Sign in to respond':'登录后接话'}</a>)}
      {archived&&work&&!past&&<a href={'/'+locale+base+linkQuery}>{en?'Open current work':'打开当前作品'}</a>}
    </>}
  </article></main><SiteFooter locale={locale}/></>;
}
