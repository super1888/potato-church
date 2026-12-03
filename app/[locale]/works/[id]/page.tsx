import {cache} from 'react';
import {publicRecord,withdrawnSingle} from '@/src/server/public-record';
import {shareMetadata} from '@/src/server/share-metadata';
import {notFound} from 'next/navigation';
import {getTranslations} from 'next-intl/server';
import {getWork,WorkError,validId} from '@/src/server/works';
import {getCommunity,getReferencedVersion} from '@/src/server/community-read';
import {selectShrineVersion} from '@/src/server/shrine';
import {PublicShrine} from '@/src/components/shrine/PublicShrine';
import {currentAccount} from '@/src/server/auth';
import {Offline} from '@/src/components/Offline';
import {SiteHeader,SiteFooter} from '@/src/components/atlas/SiteChrome';
import {Withdraw} from '@/src/components/Withdraw';
import {TicketExport} from '@/src/components/exports/TicketExport';
import {getSingleExportOptions} from '@/src/server/export-inputs';
import {Duo} from '@/src/components/community/Duo';
import {References} from '@/src/components/community/References';
import {WorkActions} from '@/src/components/community/WorkActions';
import styles from '@/src/components/record.module.css';
export const dynamic='force-dynamic';
const readRecord=cache(publicRecord);
type Params=Promise<{locale:'zh'|'en';id:string}>;
export async function generateMetadata({params}:{params:Params}) {
  const {locale,id}=await params;
  if ((locale!=='zh' && locale!=='en') || !validId(id)) notFound();
  let record;
  try {
    record=await readRecord(id);
    if(!record&&await withdrawnSingle(id,{limit:1})) return {};
  } catch { return {}; }
  if (!record) notFound();
  return shareMetadata(locale,record.kind,id);
}

export default async function WorkPage({params,searchParams}:{
  params:Params;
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
  let record,withdrawn,work,community,duo,shrine,past,original,singleOptions;
  try {
    record=await readRecord(id,version||view==='original'?undefined:locale,actor);
    withdrawn=!record&&await withdrawnSingle(id,{locale,cursor});
    if(record?.kind==='single'||withdrawn) {
      work=record?.kind==='single'?record.work:null;
      community=withdrawn||await getCommunity(id,{locale,cursor});
      if(version&&version!==work?.originalVersionId) past=await getReferencedVersion(id,version);
    }
    if(record?.kind==='duo') duo=record.duo;
    if(record?.kind==='shrine') shrine=version?selectShrineVersion(record.shrine,version):record.shrine;
    if(work&&work.ownerId===actor) {
      original=work.versionId===work.originalVersionId?work:await getWork(id);
      if(!version) singleOptions=await getSingleExportOptions(id,actor,locale);
    }
  } catch(error) {
    if(error instanceof WorkError&&error.status===400) notFound();
    return <Offline locale={locale} retryPath={'/'+locale+path}/>;
  }
  if((!work&&!duo&&!shrine&&!withdrawn)||(version&&version!==work?.originalVersionId&&!past&&!shrine)) notFound();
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
      work?<><p className={styles.stamp}>{work.recipe?(en?'Personal recipe / Family method':'个人实做／我家做法'):t('type')}</p><p>{translated?t('translation'):t('original')} · {work.locale==='zh'?'中文':'English'}</p>
        <h1 lang={work.locale}>{work.recipe?.name??work.conclusion}</h1>{work.subject&&work.contentKind==='original'&&<p lang={work.locale}>{work.subject}</p>}
        {work.recipe&&<section lang={work.locale}>
          <p>{en?'Servings':'份量'} · {work.recipe.servings}　{en?'Minutes':'分钟'} · {work.recipe.minutes}</p>
          <h2>{en?'Ingredients and amounts':'原料与用量'}</h2><ul>{work.recipe.ingredients.map((item,i)=><li key={i}>{item}</li>)}</ul>
          <h2>{en?'Steps':'步骤'}</h2><ol>{work.recipe.steps.map((step,i)=><li key={i}>{step}</li>)}</ol>
        </section>}
        {work.reason&&<><h2>{work.contentKind==='original'?t('reason'):(en?'Relation or reason':'关系与理由')}</h2><blockquote lang={work.locale}>{work.reason}</blockquote></>}
        <p>{t('author')} · <span lang={work.originalLocale}>{work.originalCredit}</span></p>
        {translated&&<><p>{t('translator')} · <span lang={work.locale}>{work.credit}</span></p>
          <a href={'/'+locale+base+'?view=original'}>{t('viewOriginal')}</a></>}
        {view==='original'&&work.originalLocale!==locale&&<a href={'/'+locale+base}>{t('backToRecord')}</a>}
        <div className={styles.actions}><a href={'/'+locale+'?eye='+id}>{t('source')}</a><a href={'/'+locale+'/compose'}>{t('compose')}</a></div>
        {actor&&singleOptions&&<TicketExport workId={id} useObjectId={singleOptions.useObjectId} revision={singleOptions.revision}
          locale={locale} actor={actor} kind="single" isPublic parts={singleOptions.parts.map(p=>({
            ...p,enabled:p.exportAllowed,granted:p.exportGranted,
          }))}/>}
        {actor===work.ownerId&&<Withdraw id={id} revision={work.revision} locale={locale}/>}</>:
        <h1>{en?'Source withdrawn':'来源已撤回'}</h1>}
      {community&&<References community={community} locale={locale} actor={actor} workId={id} workOwner={work?.ownerId??null} versionId={work?.originalVersionId} path={path}/>}
      {community&&work&&!archived&&(actor?<WorkActions work={work} original={original??null} community={community} locale={locale} actor={actor}/>:
        <a href={'/'+locale+'/login?returnTo='+encodeURIComponent('/'+locale+base)}>{en?'Sign in to respond':'登录后接话'}</a>)}
      {archived&&work&&!past&&<a href={'/'+locale+base+linkQuery}>{en?'Open current work':'打开当前作品'}</a>}
    </>}
  </article></main><SiteFooter locale={locale}/></>;
}
