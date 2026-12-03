import type {AtlasLocale} from '@/src/content/specimens';
import {atlasText} from './messages';
import {RecheckPublicHistory} from './RecheckPublicHistory';

export function MuseumMark() {
  return <svg className="museum-mark" viewBox="0 0 48 48" fill="none" aria-hidden="true">
    <g stroke="currentColor" strokeLinecap="round" strokeLinejoin="round">
      <path d="M10.5 21C9 15.8 13.2 10 19 10.2c3.1.1 5.4-2.5 10.5-.6 5 1.8 8.2 6 7.2 11.8-.7 4.9-5.8 11.1-11.4 11.1-7.5.5-12.1-4.5-14.8-11.5Z" fill="#d5bb87" strokeWidth="1.7"/>
      <path d="M15 18q3-3 5-1m6-2 2-1m-2 9q3-3 5-2m-12 5 2-1M6 29c-3 9 26.5 3.5 36-10 2.1-3.4-.7-5.1-5-4.3M19 36h11m-8 3h6" strokeWidth="1.5"/>
    </g>
  </svg>;
}

type ChromeProps = {locale: AtlasLocale; path?: string};

export function SiteHeader({locale, path = ''}: ChromeProps) {
  const t = atlasText(locale);
  return <header className="museum-header">
    {(!path || path.startsWith('?') || path.startsWith('/works/')) && <RecheckPublicHistory/>}
    <a className="museum-skip" href="#main-content">{t('skip')}</a>
    <div className="museum-header-inner">
      <a className="museum-brand" href={'/' + locale} aria-label={t('first')}>
        <MuseumMark/><span><b>{t('museum')}</b><small lang={locale === 'zh' ? 'en' : 'zh-CN'}>{t('brandNote')}</small></span>
      </a>
      <nav className="museum-nav" aria-label={t('nav')}>
        <a href={'/' + locale} className="museum-nav-atlas" aria-current={path.split('?')[0] === '' ? 'page' : undefined}>{t('atlas')}</a>
        <a href={'/' + locale + '/shrine'} aria-current={path.startsWith('/shrine') ? 'page' : undefined}>{t('shrine')}</a>
        <a href={'/' + locale + '/kitchen'} aria-current={path.startsWith('/kitchen') ? 'page' : undefined}>{locale==='en'?'Kitchen':'厨房'}</a>
        <a href={'/' + locale + '/compose'} aria-current={path.startsWith('/compose') ? 'page' : undefined}>{t('compose')}</a>
      </nav>
      <nav className="museum-langs" aria-label={t('language')}>
        <a href={'/zh' + path} lang="zh-CN" hrefLang="zh" aria-current={locale === 'zh' ? 'true' : undefined}>中</a>
        <span aria-hidden="true">/</span>
        <a href={'/en' + path} lang="en" hrefLang="en" aria-current={locale === 'en' ? 'true' : undefined}>EN</a>
      </nav>
    </div>
  </header>;
}

export function SiteFooter({locale}: ChromeProps) {
  const t = atlasText(locale);
  return <footer className="museum-footer"><div><span>{t('museum')} <span aria-hidden="true">·</span> {t('footer')}</span>
    <a href={'/' + locale + '/field-notes'}>{locale==='en'?'Submit a field note':'投稿地方风物'}</a>
    <a href={'/' + locale + '/passport'}>{locale==='en'?'My passport':'我的豆籍'}</a>
    <a href={'/' + locale + '/rights'}>{t('rights')}</a></div></footer>;
}
