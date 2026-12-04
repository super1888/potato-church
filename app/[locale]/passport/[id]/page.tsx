import {randomUUID} from 'node:crypto';
import {revalidatePath} from 'next/cache';
import {notFound,redirect} from 'next/navigation';
import {currentAccount} from '@/src/server/auth';
import {contributionTitle,listProfileWork,profileWorkOptions,readMyContributions,readPublicProfile,saveProfile,submitCuration} from '@/src/server/contribution-reads';
import {rankRoles} from '@/src/server/contributions';
import {validId} from '@/src/server/works';
import {AppealForm} from '@/src/components/contributions/RankForms';
import {SiteFooter,SiteHeader} from '@/src/components/atlas/SiteChrome';
import styles from '@/src/components/record.module.css';
import css from '@/src/components/community/paper.module.css';

export const dynamic='force-dynamic';
const pageSize=50;
const statusText:Record<string,[string,string]>={
  pending:['待核定','Awaiting qualification'],counted:['已计入','Counted'],withdrawn:['已撤销','Revoked'],
  merged:['已合并','Merged'],disputed:['争议待处理','Disputed'],suspended:['暂挂','Pending review'],
  approved:['已核定','Approved'],dismissed:['已驳回','Dismissed'],revoked:['已撤销','Revoked'],restored:['已恢复','Restored'],
  closed:['已结案','Closed'],
};
const reasonText:Record<string,[string,string]>={
  QUALIFICATION_PENDING:['需要有权编辑核定该项增量。','An editor must qualify this contribution.'],
  HISTORICAL_EVIDENCE_INCOMPLETE:['历史版本的用量或步骤证据不足。','The historical version lacks verified amounts or steps.'],
  HISTORICAL_REVIEW_REQUIRED:['历史证据缺少可追溯的核定决定。','The historical evidence has no traceable approval.'],
  AWAITING_BASE_QUALIFICATION:['代表作证据已核定，等待原作基础项核定后计入。','Evidence has been approved. The award will count once the original base contribution qualifies.'],
};

export default async function Passport({params,searchParams}:{
  params:Promise<{locale:'zh'|'en';id:string}>;searchParams:Promise<{page?:string;application?:string}>;
}) {
  const [{locale,id:requestedId},{page:requestedPage,application}]=await Promise.all([params,searchParams]);
  const id=requestedId.toLowerCase();
  const page=Number(requestedPage??1),offset=(page-1)*pageSize;
  if(!validId(id)||page<1||!Number.isSafeInteger(offset)) notFound();
  const path='/passport/'+id,localPath='/'+locale+path;
  const actor=(await currentAccount())?.id;
  const owner=actor===id;
  const [savedProfile,privateView,options,roles]=await Promise.all([readPublicProfile(id,locale),owner?readMyContributions(id):null,
    owner?profileWorkOptions(id,offset):[],owner?rankRoles(id):null]);
  if(!savedProfile&&!owner) notFound();
  const profile=savedProfile??{nickname:null,taste:null,title:contributionTitle(0,locale),works:[]};
  const en=locale==='en';
  const label=(value:string)=>statusText[value]?.[en?1:0]??value;
  const explanation=(value:string)=>reasonText[value]?.[en?1:0]??value;
  const source=(workId:string,versionId?:string|null)=>'/'+locale+'/works/'+workId+(versionId?'?version='+versionId:'');
  async function save(form:FormData) {
    'use server';
    if((await currentAccount(true))?.id!==id) notFound();
    await saveProfile(id,String(form.get('nickname')??''),String(form.get('taste')??''));
    revalidatePath(localPath);
  }
  async function setWork(form:FormData) {
    'use server';
    if((await currentAccount(true))?.id!==id) notFound();
    await listProfileWork(id,String(form.get('workId')??''),form.get('public')==='yes');
    revalidatePath(localPath);
  }
  async function apply(form:FormData) {
    'use server';
    if((await currentAccount(true))?.id!==id) notFound();
    await submitCuration(id,String(form.get('key')??''),String(form.get('proposal')??''));
    redirect(localPath+'?application=received');
  }

  function reviewReason(verdict:string|null,reason:string|null) {
    return reason&&<p>{verdict?label(verdict)+' · ':''}{explanation(reason)}</p>;
  }

  const standing=privateView?.standing;
  const additional=options.length>pageSize||Boolean(privateView&&
    [privateView.base.length,privateView.candidates.length,privateView.representatives.length,privateView.evidence.length].some(length=>length>offset+pageSize));
  return <><SiteHeader locale={locale} path={path}/><main id="main-content" className={styles.shell}><article className={styles.paper}>
    <h1>{profile.nickname??(en?'Bean passport':'豆籍')}</h1>
    <p>{profile.title}</p>
    {profile.taste&&<p>{profile.taste}</p>}
    {profile.works.length>0&&<section className={css.section}><h2>{en?'Public works':'主动公开的作品'}</h2>
      <ul className={css.referenceList}>{profile.works.map(work=><li key={work.id}><a href={source(work.id)}>{work.title}</a></li>)}</ul>
    </section>}
    {privateView&&standing&&<>
      <section className={css.section}><h2>{en?'My contribution record':'我的贡献明细'}</h2>
        <p>{standing.level?'Lv.'+standing.level:contributionTitle(0,locale)} · {standing.points} {en?'points':'点'} · {standing.representatives} {en?'representative works':'件代表作'}</p>
        {standing.next?<p>{en?`To Lv.${standing.next.level} · ${standing.next.points} more points and ${standing.next.representatives} more works`:
          `距 Lv.${standing.next.level} 还差 ${standing.next.points} 点、${standing.next.representatives} 件代表作`}</p>:
          <p>{en?'Highest level reached':'已达最高阶'}</p>}
        {standing.canApply&&<details className={css.panel}><summary>{en?'Apply to curate a topic':'申请专题策划'}</summary>
          <form action={apply} className={css.stack}><input type="hidden" name="key" value={randomUUID()}/>
            <label className={css.field}>{en?'Topic proposal':'专题提案'}<textarea name="proposal" required maxLength={1500}/></label>
            <div><button>{en?'Submit application':'提交策划申请'}</button></div></form>
        </details>}
        {application==='received'&&<p role="status">{en?'Application received.':'专题策划申请已受理。'}</p>}
        {(roles?.editor||roles?.reviewer)&&<p><a href={'/'+locale+'/contribution-reviews'}>{en?'Contribution review queue':'贡献核定与复核'}</a></p>}
      </section>
      <details className={css.panel}><summary>{en?'Edit public passport':'编辑公开豆籍'}</summary>
        <form action={save} className={css.stack}>
          <label className={css.field}>{en?'Nickname':'昵称'}<input name="nickname" defaultValue={profile.nickname??''} maxLength={80}/></label>
          <label className={css.field}>{en?'Taste':'口味'}<input name="taste" defaultValue={profile.taste??''} maxLength={160}/></label>
          <div><button>{en?'Save profile':'保存豆籍'}</button></div>
        </form>
        <ul className={css.referenceList}>{options.slice(0,pageSize).map(work=><li key={work.id}><form action={setWork} className={css.row}>
          <input type="hidden" name="workId" value={work.id}/><input type="hidden" name="public" value={work.listed?'no':'yes'}/>
          <a href={source(work.id)}>{work.title}</a>
          <button>{work.listed?(en?'Hide from passport':'从豆籍隐藏'):(en?'Show on passport':'在豆籍公开')}</button>
        </form></li>)}</ul>
      </details>
      {(privateView.base.length>0||privateView.candidates.length>0)&&<section className={css.section}><h2>{en?'Base contributions':'基础贡献'}</h2>
        <ul className={css.referenceList}>{privateView.base.slice(offset,offset+pageSize).map(item=><li key={item.id}>
          <h3>{item.published?<a href={source(item.workId,item.versionId)}>{item.title}</a>:item.title??(en?'Source unavailable':'来源已停供')}</h3>
          <p>{label(item.disputed?'disputed':item.state)} · {item.state==='counted'?item.points:0} {en?'base points':'基础点'}</p>
          <p>{explanation(item.reason)}</p>
          {item.sourceWorkId&&<p><a href={source(item.sourceWorkId,item.sourceVersionId)}>{en?'Referenced original':'所接原作'}</a></p>}
          {item.mergedWorkId&&<p><a href={source(item.mergedWorkId)}>{en?'Canonical work':'归并后的原作'}</a></p>}
          {reviewReason(item.reviewVerdict,item.reviewReason)}
          <AppealForm actor={id} locale={locale} id={item.id} ledger="base"/>
        </li>)}
        {privateView.candidates.slice(offset,offset+pageSize).map(item=><li key={item.versionId}>
          <h3>{item.factPending?item.title:<a href={source(item.workId,item.versionId)}>{item.title}</a>}</h3>
          <p>{item.factPending?(en?'Awaiting source review':'待出处核验'):label('pending')}</p>
        </li>)}</ul>
      </section>}
      {(privateView.representatives.length>0||privateView.evidence.length>0)&&<section className={css.section}><h2>{en?'Representative works and evidence':'代表作与证据'}</h2>
        <ul className={css.referenceList}>{privateView.representatives.slice(offset,offset+pageSize).map(item=><li key={item.id}>
          <h3>{item.versionId?<a href={source(item.id,item.versionId)}>{item.title}</a>:(en?'Source unavailable':'来源已停供')}</h3>
          <p>{item.author} · {label(item.disputed?'disputed':item.state)} {item.state==='counted'&&(en?'· 5 points, 1 work':'· 5 点、1 件')}</p>
          <p>{explanation(item.reason)}</p>
          {reviewReason(item.reviewVerdict,item.reviewReason)}
          <AppealForm actor={id} locale={locale} id={item.id} ledger="representative"/>
        </li>)}</ul>
        <ul className={css.referenceList}>{privateView.evidence.slice(offset,offset+pageSize).map(item=><li key={item.id}>
          <p><a href={source(item.normalizedWorkId)}>{en?'Original work':'归属原作'}</a> · {label(item.disputed?'disputed':item.state)}</p>
          {item.workId&&<p><a href={source(item.workId,item.versionId)}>{item.title??(en?'Evidence':'证据版本')}</a> · {item.author}</p>}
          <p>{explanation(item.reason)}</p>
          {reviewReason(item.reviewVerdict,item.reviewReason)}
          <AppealForm actor={id} locale={locale} id={item.id} ledger="evidence"/>
        </li>)}</ul>
      </section>}
      {(page>1||additional)&&<nav aria-label={en?'Contribution pages':'贡献分页'} className={styles.actions}>
        {page>1&&<a href={localPath+'?page='+(page-1)}>{en?'Previous page':'上一页'}</a>}
        {additional&&<a href={localPath+'?page='+(page+1)}>{en?'Next page':'下一页'}</a>}
      </nav>}
    </>}
  </article></main><SiteFooter locale={locale}/></>;
}
