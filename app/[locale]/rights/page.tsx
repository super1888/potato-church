import {randomUUID} from 'node:crypto';
import {getTranslations} from 'next-intl/server';
import {redirect} from 'next/navigation';
import {SiteHeader,SiteFooter} from '@/src/components/atlas/SiteChrome';
import {currentAccount} from '@/src/server/auth';
import {authorNotices} from '@/src/server/editorial';
import {hasReceipt,lodgeRequest} from '@/src/server/rights';
import styles from '@/src/components/record.module.css';
export const dynamic='force-dynamic';
export default async function Rights({params,searchParams}: {params:Promise<{locale:'zh'|'en'}>,searchParams:Promise<{receipt?:string}>}) {
  const {locale}=await params;
  const en=locale==='en';
  const t=await getTranslations({locale,namespace:'Rights'});
  const account=await currentAccount().catch(()=>null);
  const notices=account ? await authorNotices(account.id).catch(()=>null) : [];
  const {receipt}=await searchParams;
  const accepted=account && receipt ? await hasReceipt(account.id,receipt).catch(()=>null) : false;
  async function submit(data:FormData) {
    'use server';
    const owner=await currentAccount();
    if(!owner) redirect('/'+locale+'/login?returnTo=/'+locale+'/rights');
    const response=await lodgeRequest(owner.id,String(data.get('key')),String(data.get('kind')),data.has('decision')?String(data.get('decision')):undefined);
    if(!response.id) redirect('/'+locale+'/rights?receipt=retry');
    redirect('/'+locale+'/rights?receipt='+response.id);
  }
  return <><SiteHeader locale={locale} path="/rights"/><main className={styles.shell} id="main-content"><article className={styles.paper}>
    <h1>{t('title')}</h1><p>{t('intro')}</p><p>{t('controls')}</p>
    {notices===null&&<p role="status">{en?'Editorial notices are temporarily unavailable.':'编辑处置通知暂时无法读取。'}</p>}
    {notices&&notices.length>0&&<section aria-label={en?'Editorial notices':'编辑处置通知'}><h2>{en?'Works removed from display':'已撤展的作品'}</h2>
      {notices.map(notice=><article key={notice.id}><p>{en?'Work':'作品'} <code>{notice.workId}</code></p>
        <p>{en?'Version':'版本'} <code>{notice.versionId}</code></p><p>{en?'Reason':'撤展原因'} · {notice.reason}</p>
        <form action={submit}><input type="hidden" name="key" value={randomUUID()}/><input type="hidden" name="kind" value="editorial_review"/>
          <input type="hidden" name="decision" value={notice.id}/><button type="submit">{en?'Request an independent review':'申请独立复核'}</button></form></article>)}</section>}
    <h2>{t('contact')}</h2><p>{t('scope')}</p>
    {process.env.POTATO_MODE==='local'&&<p>{t('local')}</p>}
    {accepted===null&&<p role="status">{en?'Your receipt is temporarily unavailable. Reload to check again.':'受理回执暂时无法读取，请稍后刷新核对。'}</p>}
    {(accepted||receipt==='retry')&&<p role="status">{receipt==='retry'?(en?'Please submit again.':'请重新提交。'):(en?'Receipt number: ':'受理编号 ')+receipt}</p>}
    {account?<form action={submit}><input type="hidden" name="key" value={randomUUID()}/><label>{en?'Request type':'受理事项'}{' '}<select name="kind"><option value="access">{en?'Access my data':'查询本人资料'}</option><option value="withdraw">{en?'Withdraw permission':'撤回授权'}</option><option value="delete">{en?'Delete my data':'删除本人资料'}</option></select></label>{' '}<button type="submit">{en?'Submit request':'提交受理'}</button></form>:<a href={'/'+locale+'/login?returnTo=/'+locale+'/rights'}>{t('login')}</a>}
    </article></main><SiteFooter locale={locale}/></>;
}
