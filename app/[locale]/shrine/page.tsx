import {currentAccount} from '@/src/server/auth';
import {listMyShrines} from '@/src/server/shrine';
import {SiteHeader,SiteFooter} from '@/src/components/atlas/SiteChrome';
import {RecheckPublicHistory} from '@/src/components/atlas/RecheckPublicHistory';
import {Offline} from '@/src/components/Offline';
import {Ask} from '@/src/components/shrine/Ask';
import {titles} from '@/src/components/shrine/labels';
import sheet from '@/src/components/record.module.css';
import css from '@/src/components/shrine/shrine.module.css';
import paper from '@/src/components/community/paper.module.css';

export const dynamic='force-dynamic';
export const runtime='nodejs';
export default async function ShrinePage({params}:{params:Promise<{locale:'zh'|'en'}>}) {
  const {locale}=await params;
  const en=locale==='en';
  let account,history;
  try {
    account=await currentAccount();history=account?await listMyShrines(account.id):[];
  } catch {return <Offline locale={locale} retryPath={'/'+locale+'/shrine'}/>;}
  return <><SiteHeader locale={locale} path="/shrine"/><RecheckPublicHistory/>
    <main id="main-content" className={sheet.shell}><article className={sheet.paper}>
      <header className={css.heading}><div><h1>{en?'Potato God Shrine':'土豆神坛'}</h1>
        <p>{en?'Bring Potato God a story, a kitchen saying, a handful of ingredients or a question about potatoes.':'给土豆神留一件心事、一句厨房话，或问问手里的土豆能做什么。'}</p></div>
        <img className={css.plate} src="/art/moon-plate.svg" width="410" height="200" alt=""/></header>
      {account?<Ask locale={locale} actor={account.id}/>:<><p>{Object.values(titles[locale]).join(' · ')}</p>
        <a className="atlas-primary" href={'/'+locale+'/login?returnTo='+encodeURIComponent('/'+locale+'/shrine')}>{en?'Sign in to ask privately':'登录后私下提问'}</a></>}
      {account&&<section className={paper.section}><h2>{en?'My shrine sessions':'我的神坛档案'}</h2>
        {history.length?<ol className={css.history}>{history.map(item=><li key={item.id}><a href={'/'+locale+'/shrine/'+item.id}>
          {titles[locale][item.mode]} · <span lang={item.locale}>{item.text}</span></a></li>)}</ol>:
          <p>{en?'Your saved questions will appear here.':'保存后的提问会列在这里。'}</p>}</section>}
    </article></main><SiteFooter locale={locale}/></>;
}
