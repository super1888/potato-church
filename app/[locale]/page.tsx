import {cache} from 'react';
import {shareMetadata} from '@/src/server/share-metadata';
import {notFound} from 'next/navigation';
import {getFeaturedWorks, validId} from '@/src/server/works';
import {specimens} from '@/src/content/specimens';
import {Offline} from '@/src/components/Offline';
import {atlasText} from '@/src/components/atlas/messages';
import {Rotation} from '@/src/components/atlas/Rotation';
import {SiteHeader, SiteFooter} from '@/src/components/atlas/SiteChrome';

export const dynamic = 'force-dynamic';

const illustrations = new Map([
  [specimens[0].id, 'moon-plate.svg'],
  [specimens[1].id, 'dumpling-plate.svg'],
  [specimens[2].id, 'monday-plate.svg'],
]);
const number = (index: number) => String(index + 1).padStart(2, '0');

type PageProps = {
  params: Promise<{locale: string}>;
  searchParams: Promise<{eye?: string | string[]; from?: string | string[]}>;
};

const featured=cache(getFeaturedWorks);
export async function generateMetadata({params}:PageProps) {
  const {locale}=await params;
  if (locale!=='zh' && locale!=='en') notFound();
  try { await featured(locale); } catch { return {}; }
  return shareMetadata(locale,'home');
}

export default async function AtlasPage({params, searchParams}: PageProps) {
  const [{locale}, {eye, from}] = await Promise.all([params, searchParams]);
  if (locale !== 'zh' && locale !== 'en') notFound();
  const t = atlasText(locale);
  let records: Awaited<ReturnType<typeof getFeaturedWorks>>;
  try { records = await featured(locale); }
  catch {
    const retryPath = '/' + locale + (typeof eye === 'string' && validId(eye) ? '?eye=' + eye : '');
    return <Offline locale={locale} retryPath={retryPath}/>;
  }

  const exhibits = records.map((work, index) => ({
    ...work, index, plate: illustrations.get(work.id) ?? 'potato-armillary.svg',
  }));
  const selected = exhibits.find(work => work.id === eye) ?? exhibits[0];
  const path = selected && eye === selected.id ? '?eye=' + selected.id : '';
  const base = '/' + locale;

  function eyeButton(work: typeof exhibits[number]) {
    const active = selected.id === work.id;
    return <button key={work.id} type="submit" name="eye" value={work.id}
      className={'atlas-pin atlas-pin-' + work.index} aria-pressed={active}
      autoFocus={eye === work.id && from !== 'index'} aria-describedby={active ? 'exhibit-title' : undefined}
      aria-label={t('eye') + ' ' + number(work.index) + ' · ' + work.subject}>
      <span className="eye-number">{number(work.index)}</span><span className="eye-subject" lang={work.locale}>{work.subject}</span>
      {active && <span className="eye-check" aria-hidden="true">✓</span>}
    </button>;
  }
  return <>
    <SiteHeader locale={locale} path={path}/>
    <main id="main-content" className="atlas-main">
      <div className="atlas-heading">
        <div><h1>{t('title')}</h1><p>{t('subtitle')}</p></div>
      </div>
      {selected ? <>
        <div className="atlas-spread">
          <section className="atlas-instrument" aria-label={t('plate')}>
            <div className="atlas-plate-title"><span className="atlas-star" aria-hidden="true">✧</span>{t('plate')}</div>
            <div className="atlas-stage">
              <img className="atlas-globe" src="/art/potato-armillary.svg" width="730" height="435" alt={t('diagram')} fetchPriority="high"/>
              <form method="get" action={base}>
                <div className="atlas-pins">{exhibits.slice(0, 3).map(eyeButton)}</div>
              </form>
            </div>
            {exhibits.length > 3 && <form className="atlas-extra-pins" method="get" action={base}>
              {exhibits.slice(3).map(eyeButton)}
            </form>}
            <div className="atlas-rotation-layer">
              <Rotation labels={{start:t('rotate'), stop:t('rotateOff'), loading:t('loading'), failed:t('failed'), hint:t('hint'), reduced:t('offlineMotion')}}/>
            </div>
          </section>
          <article className="atlas-card" aria-labelledby="exhibit-title" data-testid="featured-card">
            <div className="atlas-card-header"><span>{t('featured')}</span><span className="catalog-id">PEM / {number(selected.index)}</span></div>
            <div className="atlas-picture"><img src={'/art/' + selected.plate} alt="" width="410" height="200" fetchPriority="high"/></div>
            <div className="atlas-card-copy">
              <span className="atlas-content-stamp">{t('stamp')}</span>
              <h2 id="exhibit-title" lang={selected.locale}>{selected.conclusion}</h2>
              <p lang={selected.locale}>{selected.reason}</p>
              <div className="atlas-byline"><span>{t('author')} · <b lang={selected.originalLocale}>{selected.originalCredit}</b></span>
                {selected.versionId !== selected.originalVersionId && <span>{t('translator')} · <b lang={selected.locale}>{selected.credit}</b></span>}
                <span>{t(selected.versionId !== selected.originalVersionId ? 'translation' : 'original', {language: t(selected.locale)})}</span></div>
            </div>
            <div className="atlas-ticket">
              {selected.versionId !== selected.originalVersionId && <a href={base + '/works/' + selected.id + '?view=original'}>{t('viewOriginal')}</a>}
              <a href={base + '/works/' + selected.id}>{t('source')} <span aria-hidden="true">↗</span></a>
            </div>
          </article>
        </div>
        <div className="atlas-create-row"><a href={base + '/compose'} className="atlas-primary"><span aria-hidden="true">✎</span>{t('compose')}<span aria-hidden="true">↗</span></a>
          <a href={base + '/shrine'}>{t('shrine')} <span aria-hidden="true">↗</span></a></div>
        <section id="collection" className="atlas-directory" aria-labelledby="directory-title">
          <div className="directory-heading"><h2 id="directory-title">{t('collection')}</h2><span aria-hidden="true">{String(exhibits.length).padStart(2,'0')}</span></div>
          <form method="get" action={base}><input type="hidden" name="from" value="index"/><div className="directory-grid">{exhibits.map(work => <button key={work.id} type="submit" name="eye" value={work.id}
            className="directory-item" aria-pressed={work.id === selected.id} autoFocus={from === 'index' && eye === work.id}>
            <img src={'/art/' + work.plate} width="75" height="52" alt="" loading="lazy"/>
            <span className="directory-text"><small className="catalog-id">PEM / {number(work.index)}</small><b lang={work.locale}>{work.subject}</b></span>
            <span className="directory-arrow" aria-hidden="true">{work.id === selected.id ? '✓' : '↗'}</span>
            {work.id === selected.id && <span className="museum-visually-hidden">{t('selected')}</span>}
          </button>)}</div></form>
        </section>
        <span role="status" aria-live="polite" aria-atomic="true" className="museum-visually-hidden">{t('selected')} · {selected.subject}</span>
      </> : <section className="atlas-empty"><p>{t('empty')}</p><a href={base+'/compose'}>{t('compose')}</a></section>}
    </main>
    <SiteFooter locale={locale}/>
  </>;
}
