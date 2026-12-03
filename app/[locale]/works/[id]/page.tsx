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
import {pool} from '@/src/server/db';
import {kitchenSources,kitchenWishPageSize,readKitchenWishes,readRecipeOrigin,readRecipeVersions,readRecipeWish,readReproductions,type KitchenSource,type KitchenWish} from '@/src/server/kitchen-read';
import {photoOptions} from '@/src/server/photos';
import {KitchenLinks} from '@/src/components/kitchen/KitchenLinks';
import {Photos} from '@/src/components/kitchen/Photos';
import {RecipeContent} from '@/src/components/kitchen/RecipeContent';
import {Duo} from '@/src/components/community/Duo';
import {References} from '@/src/components/community/References';
import {ReportWork} from '@/src/components/community/ReportWork';
import {WorkActions} from '@/src/components/community/WorkActions';
import {FactContent,FactLinks} from '@/src/components/contributions/FactContent';
import {readFactLinks} from '@/src/server/local-facts';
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
  searchParams:Promise<{view?:string;version?:string;cursor?:string;wish?:string;wishPage?:string}>;
}){
  const [{locale,id},{view,version,cursor,wish:focusId,wishPage}]=await Promise.all([params,searchParams]);
  const page=wishPage===undefined?1:Number(wishPage);
  if(!validId(id)||(version&&!validId(version))||(focusId&&!validId(focusId))||
    !Number.isSafeInteger(page)||page<1||!Number.isSafeInteger((page-1)*kitchenWishPageSize)) notFound();
  const en=locale==='en';
  const base='/works/'+id;
  const query=new URLSearchParams();
  if(view==='original') query.set('view','original');
  if(version) query.set('version',version);
  if(focusId) query.set('wish',focusId);
  if(wishPage) query.set('wishPage',wishPage);
  const path=base+(query.size?'?'+query:'');
  const account=await currentAccount().catch(()=>null);
  const actor=account?.id??null;
  let record,withdrawn,work,community,duo,shrine,past,original,singleOptions;
  let photos:Awaited<ReturnType<typeof photoOptions>>=[];
  let history:Awaited<ReturnType<typeof readRecipeVersions>>=[];
  let related:Awaited<ReturnType<typeof readReproductions>>=[];
  let origin:Awaited<ReturnType<typeof readRecipeOrigin>>=null;
  let wish:Awaited<ReturnType<typeof readRecipeWish>>=null;
  let topics:{source:KitchenSource|null;wishes:KitchenWish[]}[]=[];
  let factLinks:Awaited<ReturnType<typeof readFactLinks>>=[];
  let moreWishes=false;
  try {
    record=await readRecord(id,version||view==='original'?undefined:locale,actor);
    withdrawn=!record&&await withdrawnSingle(id,{locale,cursor});
    if(record?.kind==='single'||withdrawn) {
      work=record?.kind==='single'?record.work:null;
      community=withdrawn?withdrawn.thread:await getCommunity(id,{locale,cursor});
      if(version&&version!==work?.originalVersionId) past=await getReferencedVersion(id,version);
    }
    if(record?.kind==='duo') duo=record.duo;
    if(record?.kind==='shrine') shrine=version?selectShrineVersion(record.shrine,version):record.shrine;
    if(work&&work.ownerId===actor) {
      original=work.versionId===work.originalVersionId?work:await getWork(id);
      if(!version&&!work.fact) singleOptions=await getSingleExportOptions(id,actor,locale);
    }
    if(work?.fact||withdrawn) factLinks=await readFactLinks(id,version);
    if(work&&!work.fact||shrine||withdrawn) {
      const candidates=shrine?shrine.parts.filter(part=>part.isAi&&part.recipe).map(part=>part.versionId):
        work&&past?.state!=='withdrawn'?[version??work.originalVersionId]:[];
      const [sources,listed,reproductions]=await Promise.all([kitchenSources(pool(),id,candidates),
        readKitchenWishes(id,actor,{versionId:version,focusId,page}),readReproductions(id,version)]);
      related=reproductions;
      moreWishes=listed.hasMore;
      if(shrine) {
        topics=sources.map(source=>({source,wishes:listed.wishes.filter(wish=>wish.state==='available'&&wish.versionId===source.versionId)}));
        const hidden=listed.wishes.filter(wish=>wish.state==='withdrawn');
        if(hidden.length) topics.push({source:null,wishes:hidden});
      } else if(sources[0]||listed.wishes.length) {
        topics=[{source:sources[0]??null,wishes:listed.wishes}];
      }
    }
    if(work?.recipe&&(past?.recipe||!version||version===work.versionId)) {
      const shown=version??work.versionId;
      [origin,wish,photos,history]=await Promise.all([readRecipeOrigin(id,shown),readRecipeWish(id),
        photoOptions(id,shown,actor===work.ownerId?actor:null),readRecipeVersions(id)]);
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
  function wishPagePath(number:number) {
    const next=new URLSearchParams(query);
    next.delete('wishPage');
    if(number>1) next.set('wishPage',String(number));
    return '/'+locale+base+(next.size?'?'+next:'')+'#interest-challenges';
  }
  return <><SiteHeader locale={locale} path={path}/><main className={styles.shell} id="main-content"><article className={styles.paper}>
    {shrine?<PublicShrine shrine={shrine} locale={locale} actor={actor}/>:duo?<Duo card={duo} locale={locale} actor={actor} preview={false}/>:<>
      {past?<><span className={styles.stamp}>{en?'Referenced version':'所引版本'}</span>
        {past.state==='available'&&<p>{past.sourceVersionId?t('translation'):t('original')} · {past.locale==='zh'?'中文':'English'}</p>}
        <h1 lang={past.locale??undefined}>{past.state==='withdrawn'?(en?'Source withdrawn':'来源已撤回'):past.text}</h1>
        {past.recipe&&past.locale&&<><p className={styles.stamp}>{en?'Personal recipe / Family method':'个人实做／我家做法'}</p>
          <RecipeContent recipe={past.recipe} locale={locale} language={past.locale}/></>}
        {past.fact&&<><p className={styles.stamp}>{en?'Sourced field note':'地方风物（附权威出处）'}</p>
          <FactContent fact={past.fact} locale={locale}/></>}
        {past.subject&&<p lang={past.locale??undefined}>{past.subject}</p>}
        {past.reason&&<blockquote lang={past.locale??undefined}>{past.reason}</blockquote>}
        {past.originalCredit&&<p>{t('author')} · <span lang={past.originalLocale??undefined}>{past.originalCredit}</span></p>}
        {past.sourceVersionId&&past.credit&&<><p>{t('translator')} · <span lang={past.locale??undefined}>{past.credit}</span></p>
          <a href={'/'+locale+base+'?version='+past.sourceVersionId}>{t('viewOriginal')}</a></>}
        {work&&<a href={'/'+locale+base}>{en?'Read current version':'阅读当前版本'}</a>}</>:
      work?<><p className={styles.stamp}>{work.fact?(en?'Sourced field note':'地方风物（附权威出处）'):
        work.recipe?(en?'Personal recipe / Family method':'个人实做／我家做法'):t('type')}</p><p>{translated?t('translation'):t('original')} · {work.locale==='zh'?'中文':'English'}</p>
        <h1 lang={work.locale}>{work.recipe?.name??work.conclusion}</h1>{work.subject&&work.contentKind==='original'&&<p lang={work.locale}>{work.subject}</p>}
        {work.recipe&&<RecipeContent recipe={work.recipe} locale={locale} language={work.locale}/>}
        {work.fact&&<FactContent fact={work.fact} locale={locale}/>}
        {work.reason&&<><h2>{work.contentKind==='original'?t('reason'):(en?'Relation or reason':'关系与理由')}</h2><blockquote lang={work.locale}>{work.reason}</blockquote></>}
        <p>{t('author')} · <span lang={work.originalLocale}>{work.originalCredit}</span></p>
        {translated&&<><p>{t('translator')} · <span lang={work.locale}>{work.credit}</span></p>
          <a href={'/'+locale+base+'?view=original'}>{t('viewOriginal')}</a></>}
        {view==='original'&&work.originalLocale!==locale&&<a href={'/'+locale+base}>{t('backToRecord')}</a>}
        <div className={styles.actions}>{work.fact?<>
          {actor===work.ownerId&&<a href={'/'+locale+'/field-notes?edit='+id}>{en?'Revise field note':'修订地方风物'}</a>}
        </>:work.recipe?<>
          <a href={'/'+locale+'/kitchen'}>{en?'Kitchen':'厨房'}</a>
          {actor===work.ownerId&&!version&&<a href={'/'+locale+'/kitchen?edit='+id}>{en?'Edit recipe':'修改实做'}</a>}
        </>:<><a href={'/'+locale+'?eye='+id}>{t('source')}</a><a href={'/'+locale+'/compose'}>{t('compose')}</a></>}</div>
        {work.recipe&&<Photos workId={id} versionId={work.versionId} photos={photos} locale={locale}
          actor={actor===work.ownerId&&!version?actor:null}/>}
        {(work.recipe||work.fact)&&actor&&!version&&<ReportWork workId={id} locale={locale} actor={actor}/>}
        {actor&&singleOptions&&<TicketExport workId={id} useObjectId={singleOptions.useObjectId} revision={singleOptions.revision}
          locale={locale} actor={actor} kind="single" isPublic photos={photos.filter(p=>p.exportable)} parts={singleOptions.parts.map(p=>({
            ...p,enabled:p.exportAllowed,granted:p.exportGranted,
          }))}/>}
        {actor===work.ownerId&&<Withdraw id={id} revision={work.revision} locale={locale}/>}</>:
        <h1>{en?'Source withdrawn':'来源已撤回'}</h1>}
      {community&&<References community={community} locale={locale} actor={actor} workId={id} workOwner={work?.ownerId??null} versionId={work?.originalVersionId} path={path}/>}
      {community&&work&&!archived&&(actor?<WorkActions work={work} original={original??null} community={community} locale={locale} actor={actor}/>:
        <a href={'/'+locale+'/login?returnTo='+encodeURIComponent('/'+locale+base)}>{en?'Sign in to respond':'登录后接话'}</a>)}
      {archived&&work&&!past&&<a href={'/'+locale+base+linkQuery}>{en?'Open current work':'打开当前作品'}</a>}
    </>}
    {history.length>0&&<details><summary>{en?'Previous recipe versions':'实做历史版本'}</summary><ul>
      {history.map(item=><li key={item.id}><a href={'/'+locale+base+'?version='+item.id}>{en?'Version ':'第 '}{item.seq}{en?'':' 版'}</a></li>)}
    </ul></details>}
    {(past?.fact||!version&&work?.fact)&&<p><a href={'/'+locale+'/field-notes?source='+id+'&version='+(version??work?.originalVersionId)}>
      {en?'Propose a sourced addition':'提交有源增补或更正'}</a></p>}
    <FactLinks links={factLinks} locale={locale}/>
    <KitchenLinks locale={locale} actor={actor} workId={id} reproductions={related} origin={origin} wish={wish} topics={topics}/>
    {(page>1||moreWishes)&&<nav aria-label={en?'Interest challenge pages':'意愿题分页'} className={styles.actions}>
      {page>1&&<a href={wishPagePath(page-1)}>{en?'Previous challenges':'上一页意愿题'}</a>}
      {moreWishes&&<a href={wishPagePath(page+1)}>{en?'More challenges':'更多意愿题'}</a>}
    </nav>}
  </article></main><SiteFooter locale={locale}/></>;
}
