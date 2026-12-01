import {randomUUID} from 'node:crypto';
import {getTranslations} from 'next-intl/server';
import {redirect} from 'next/navigation';
import {SiteHeader,SiteFooter} from '@/src/components/atlas/SiteChrome';
import {currentAccount} from '@/src/server/auth';
import {listMyGrants} from '@/src/server/grants';
import {getContactNotices} from '@/src/server/community-read';
import {RecheckPublicHistory} from '@/src/components/atlas/RecheckPublicHistory';
import {MyPermissions} from '@/src/components/community/MyPermissions';
import {authorNotices} from '@/src/server/editorial';
import {hasReceipt,lodgeRequest} from '@/src/server/rights';
import styles from '@/src/components/record.module.css';
export const dynamic='force-dynamic';
export default async function Rights({params,searchParams}: {params:Promise<{locale:'zh'|'en'}>,searchParams:Promise<{receipt?:string;status?:string}>}) {
  const {locale}=await params;
  const en=locale==='en';
  const t=await getTranslations({locale,namespace:'Rights'});
  const account=await currentAccount().catch(()=>null);
  const [notices,grants,contacts]=account ? await Promise.all([
    authorNotices(account.id).catch(()=>null),listMyGrants(account.id).catch(()=>null),getContactNotices(account.id).catch(()=>null),
  ]) : [[],[],[]];
  const interactions=en?{reply:'Reply',comment:'Comment',challenge:'Counterexample',repost:'Repost'}:
    {reply:'接话',comment:'评论',challenge:'有据抬杠',repost:'加话转发'};
  const {receipt,status}=await searchParams;
  const accepted=account && receipt ? await hasReceipt(account.id,receipt).catch(()=>null) : false;
  async function submit(data:FormData) {
    'use server';
    const unavailable = "/"+locale+"/rights?status=unavailable";
    const owner=await currentAccount(true).catch(() => redirect(unavailable));
    if(!owner) redirect('/'+locale+'/login?returnTo=/'+locale+'/rights');
    const response=await lodgeRequest(owner.id,String(data.get('key')),String(data.get('kind')),data.has('decision')?String(data.get('decision')):undefined).catch(() => redirect(unavailable));
    if(!response.id) redirect('/'+locale+'/rights?receipt=retry');
    redirect('/'+locale+'/rights?receipt='+response.id);
  }
  return <><SiteHeader locale={locale} path="/rights"/><RecheckPublicHistory/><main className={styles.shell} id="main-content"><article className={styles.paper}>
    <h1>{t('title')}</h1><p>{t('intro')}</p><p>{t('controls')}</p>
    {account&&grants&&<MyPermissions rows={grants} locale={locale} actor={account.id}/>}
    {account&&grants===null&&<p>{en?'Your permissions are temporarily unavailable.':'授权明细暂时无法读取。'}</p>}
    {account&&<section><h2>{en?'Interaction notices':'作品互动提醒'}</h2>
      {!contacts?<p>{en?'Notices are temporarily unavailable.':'互动提醒暂时无法读取。'}</p>:contacts.length===0?
        <p>{en?'No interaction notices.':'尚无互动提醒。'}</p>:
        <ul>{contacts.map(item=><li key={item.id}><a href={'/'+locale+'/works/'+item.workId}>
          {interactions[item.kind]} · {en?'View conversation':'查看相关作品'}</a></li>)}</ul>}</section>}
    {notices===null&&<p role="status">{en?'Editorial notices are temporarily unavailable.':'编辑处置通知暂时无法读取。'}</p>}
    {notices&&notices.length>0&&<section aria-label={en?'Editorial notices':'编辑处置通知'}><h2>{en?'Editorial decisions':'编辑处置'}</h2>
      {notices.map(notice=><article key={notice.id}><p>{en?'Work':'作品'} <code>{notice.workId}</code></p>
        <p>{en?'Version':'版本'} <code>{notice.versionId}</code></p><p>{notice.operation==='rewrite'?(en?'Revision requested':'要求改写'):(en?'Removal reason':'撤展原因')} · {notice.reason}</p>
        <form action={submit}><input type="hidden" name="key" value={randomUUID()}/><input type="hidden" name="kind" value="editorial_review"/>
          <input type="hidden" name="decision" value={notice.id}/><button type="submit">{en?'Request an independent review':'申请独立复核'}</button></form></article>)}</section>}
    <h2>{t('contact')}</h2><p>{t('scope')}</p>
    {process.env.POTATO_MODE==='local'&&<p>{t('local')}</p>}
    {status==='unavailable'&&<p role="status">{en?'Temporarily unavailable. Please try again later.':'受理暂不可用，请稍后重试。'}</p>}
    {accepted===null&&<p role="status">{en?'Your receipt is temporarily unavailable. Reload to check again.':'受理回执暂时无法读取，请稍后刷新核对。'}</p>}
    {(accepted||receipt==='retry')&&<p role="status">{receipt==='retry'?(en?'Please submit again.':'请重新提交。'):(en?'Receipt number: ':'受理编号 ')+receipt}</p>}
    {account?<form action={submit}><input type="hidden" name="key" value={randomUUID()}/><label>{en?'Request type':'受理事项'}{' '}<select name="kind"><option value="access">{en?'Access my data':'查询本人资料'}</option><option value="withdraw">{en?'Withdraw permission':'撤回授权'}</option><option value="delete">{en?'Delete my data':'删除本人资料'}</option></select></label>{' '}<button type="submit">{en?'Submit request':'提交受理'}</button></form>:<a href={'/'+locale+'/login?returnTo=/'+locale+'/rights'}>{t('login')}</a>}
    </article></main><SiteFooter locale={locale}/></>;
}
