import {cache} from 'react';
import {notFound} from 'next/navigation';
import {currentAccount} from '@/src/server/auth';
import {contributionTitle} from '@/src/server/contribution-reads';
import {getFeaturedWorks, listWorks} from '@/src/server/works';
import {shareMetadata} from '@/src/server/share-metadata';
import {specimens,type AtlasLocale} from '@/src/content/specimens';
import {RecheckPublicHistory} from '@/src/components/atlas/RecheckPublicHistory';
import {Art, StoryMotion} from '@/src/components/potato/Art';
import {Planet, type SproutWork} from '@/src/components/potato/Planet';
import {AskGod, CardPlay, CookPlay, GrowPlay, ReplyPlay} from '@/src/components/potato/Play';
import {Prologue} from '@/src/components/potato/prologue/Prologue';

export const dynamic = 'force-dynamic';

const sproutLimit = 5;
const readPublicTheories = cache(async (locale:AtlasLocale) => {
  try {
    const featured = await getFeaturedWorks(locale);
    return featured.length ? featured.slice(0,sproutLimit) : (await listWorks(locale,sproutLimit)).items;
  } catch {
    return null;
  }
});

export async function generateMetadata({params}: {params: Promise<{locale: string}>}) {
  const {locale} = await params;
  if (locale !== 'zh' && locale !== 'en') notFound();
  const copy = locale === 'en' ? {
    title:'Potato Church · Everything is a potato',
    description:'Poke a planet, ask the Potato God and make an outrageously potato card.',
  } : {
    title:'土豆神教 · 万物皆是土豆',
    description:'戳一戳土豆星球，问问土豆之神，做一张自己的歪理卡。',
  };
  if (!process.env.APP_ORIGIN || await readPublicTheories(locale) === null) return copy;
  const sharing = shareMetadata(locale,'home');
  return {
    ...sharing,...copy,
    openGraph:{...sharing.openGraph,...copy,siteName:locale === 'en' ? 'Potato Church' : '土豆神教'},
    twitter:{...sharing.twitter,...copy},
  };
}

export default async function Home({params,searchParams}: {
  params: Promise<{locale: string}>;
  searchParams: Promise<{eye?: string; withdrawn?:string; preview?:string}>;
}) {
  const [{locale},{eye,withdrawn,preview}] = await Promise.all([params,searchParams]);
  if (locale !== 'zh' && locale !== 'en') notFound();
  const en = locale === 'en';
  const base = '/' + locale;
  const [account,read] = await Promise.all([
    currentAccount().catch(() => null),
    readPublicTheories(locale),
  ]);
  const firstId = read?.some(work => work.id === eye) ? eye : read?.[0]?.id;
  const items: SproutWork[] = read?.length ? read.map(work => ({
    id:work.id, subject:work.subject.slice(0,72),
    reason:work.id === firstId ? work.reason : undefined,
    conclusion:work.id === firstId ? work.conclusion : work.conclusion.slice(0,78),
    credit:work.credit, originalCredit:work.originalCredit, locale:work.locale,
    originalLocale:work.originalLocale, translated:work.originalVersionId !== work.versionId,
  })) : specimens.map(work => ({
    id:work.id, ...work[locale], originalCredit:work.zh.credit, originalLocale:'zh',
    locale, translated:en, sample:true,
  }));
  const selected = items.find(item => item.id === eye);
  const ranks = Array.from({length:10},(_,index) => contributionTitle(index + 1,locale));
  if (preview === 'prologue') {
    return <>
      <RecheckPublicHistory/>
      <Prologue locale={locale} items={items} initial={selected?.id} unavailable={read === null}
        ranks={ranks} signedIn={Boolean(account)}/>
    </>;
  }
  const languageSuffix = selected ? '?eye=' + selected.id : '';

  return <div className="spud-story">
    <StoryMotion/>
    <RecheckPublicHistory/>
    <a href="#main-content" className="spud-skip">{en ? 'Skip to the story' : '跳至主要内容'}</a>
    <header className="spud-header">
      <a className="spud-brand" href={base}><span className="spud-brand-face" aria-hidden="true"/>{en ? 'Potato Church' : '土豆神教'}</a>
      <nav aria-label={en ? 'Story chapters' : '主导航'}>
        <a href="#universe">{en ? 'Universe' : '土豆宇宙'}</a>
        <a href="#god">{en ? 'Ask the god' : '问问神'}</a>
        <a href="#play">{en ? 'Playground' : '游乐场'}</a>
      </nav>
      <div className="spud-header-actions">
        <a className="spud-language" href={(en ? '/zh' : '/en') + languageSuffix}
          lang={en ? 'zh-CN' : 'en'} hrefLang={en ? 'zh' : 'en'}>{en ? '中文' : 'EN'}</a>
        <a className="spud-btn spud-btn--small" href="#play">{en ? 'Make a card' : '做张歪理卡'} <span aria-hidden="true">↗</span></a>
      </div>
    </header>
    <main id="main-content" tabIndex={-1}>
      <section className="spud-scene spud-universe" id="universe" aria-labelledby="universe-title">
        <div className="spud-scene-inner">
          <div className="spud-copy spud-copy--hero">
            {withdrawn === '1' && <p className="spud-receipt" role="status">{en ? 'Your card has been tucked away.' : '那张卡已经收起来了。'}</p>}
            <p className="spud-kicker"><span aria-hidden="true">✦</span> {en ? 'A small potato universe' : '一颗小小的土豆宇宙'}</p>
            <h1 id="universe-title">{en ? <>Everything<br/>is a <em>potato.</em></> : <>万物皆是<br/><em>土豆。</em></>}</h1>
            <p>{en ? 'The moon has craters. Potatoes have eyes. Clearly, the moon is a potato.' : '月亮有坑，土豆也有坑。你看，这不就对上了？'}</p>
            <a className="spud-btn" href="#play">{en ? 'Make my potato theory' : '我也来歪一下'}<span aria-hidden="true">↗</span></a>
          </div>
          <Planet items={items} locale={locale} initial={selected?.id} unavailable={read === null}/>
          <a className="spud-scroll" href="#god"><span aria-hidden="true">↓</span>{en ? 'Scroll to meet the god' : '往下滚，去见土豆之神'}</a>
        </div>
      </section>
      <section className="spud-scene spud-god" id="god" aria-labelledby="god-title">
        <AskGod locale={locale}/>
      </section>
      <section className="spud-scene spud-make" id="play" aria-labelledby="make-title">
        <CardPlay locale={locale}/>
      </section>
      <section className="spud-scene spud-reply" id="reply" aria-labelledby="reply-title">
        <ReplyPlay locale={locale}/>
      </section>
      <section className="spud-scene spud-cook" id="cook" aria-labelledby="cook-title">
        <CookPlay locale={locale}/>
      </section>
      <section className="spud-scene spud-grow" id="grow" aria-labelledby="grow-title">
        <GrowPlay locale={locale} ranks={ranks}/>
      </section>
      <section className="spud-scene spud-join" id="join" aria-labelledby="join-title">
        <div className="spud-scene-inner">
          <div className="spud-copy">
            <p className="spud-kicker"><span aria-hidden="true">✦</span> {en ? 'Come on in' : '入伙'}</p>
            <h2 id="join-title">{en ? <>There’s room<br/>for one more.</> : <>快来，<br/>给你留了位。</>}</h2>
            <a className="spud-btn" href={base + (account ? '/compose' : '/login')}>{en ?
              account ? 'Start creating' : 'Count me in' :
              account ? '去创作' : '算我一个'} <span aria-hidden="true">↗</span></a>
          </div>
          <Art scene="party"/>
        </div>
      </section>
    </main>
    <footer className="spud-footer">
      <a className="spud-brand" href="#universe"><span className="spud-brand-face" aria-hidden="true"/>{en ? 'Potato Church' : '土豆神教'}</a>
      <a href={base + '/shrine'}>{en ? 'Visit the shrine' : '去神坛坐坐'}</a>
      <a href={base + '/kitchen'}>{en ? 'Visit the kitchen' : '去厨房看看'}</a>
      <a href="#universe">{en ? 'Back to the universe' : '回到土豆宇宙'} ↑</a>
    </footer>
  </div>;
}
