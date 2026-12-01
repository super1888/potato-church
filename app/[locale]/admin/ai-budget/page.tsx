import {notFound,redirect} from 'next/navigation';
import {SiteHeader,SiteFooter} from '@/src/components/atlas/SiteChrome';
import {RecheckPublicHistory} from '@/src/components/atlas/RecheckPublicHistory';
import {Offline} from '@/src/components/Offline';
import {configuredModel,providerReady} from '@/src/server/ai-provider';
import {BudgetForm} from '@/src/components/BudgetForm';
import {currentAccount} from '@/src/server/auth';
import {readBudgetForAdmin} from '@/src/server/ai-budget-admin';
import {WorkError} from '@/src/server/works';
import styles from '@/src/components/record.module.css';

export const dynamic='force-dynamic';
export const runtime='nodejs';
export default async function BudgetAdmin({params}:{params:Promise<{locale:'zh'|'en'}>}) {
  const {locale}=await params;
  const path='/admin/ai-budget';
  const retryPath='/'+locale+path;
  let account;
  try { account=await currentAccount(); }
  catch { return <Offline locale={locale} retryPath={retryPath}/>; }
  if(!account) redirect('/'+locale+'/login?returnTo='+encodeURIComponent(retryPath));
  let config;
  try { config=await readBudgetForAdmin(account.id); }
  catch(error) {
    if(error instanceof WorkError && error.status===403) notFound();
    return <Offline locale={locale} retryPath={retryPath}/>;
  }
  const en=locale==='en';
  return <><SiteHeader locale={locale} path={path}/><RecheckPublicHistory/>
    <main className={styles.shell} id="main-content"><article className={styles.paper}>
      <h1>{en?'AI budget':'AI 预算管理'}</h1>
      <p>{en?'Daily limits reset at 00:00 UTC. Changes apply to new requests. Existing reservations keep their original rates.':
        '每日额度于 UTC 00:00 重置。新请求使用保存后的配额，已有预留沿用原费率。'}</p>
      <BudgetForm locale={locale} actor={account.id} config={config} model={configuredModel()} connected={providerReady()}/>
    </article></main><SiteFooter locale={locale}/></>;
}
