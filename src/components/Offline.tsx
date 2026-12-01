import {SiteHeader, SiteFooter} from './atlas/SiteChrome';
import styles from './record.module.css';
type Locale = 'zh'|'en';

export function Offline({locale, retryPath}: {locale:Locale; retryPath?:string}) {
  const en = locale === 'en';
  const languagePath = retryPath === undefined ? '/offline' : retryPath.slice(('/' + locale).length);
  return <><SiteHeader locale={locale} path={languagePath}/><main id="main-content" className={styles.shell} data-testid="offline">
    <article className={styles.paper}>
      <p className={styles.stamp}>{en?'Archive notice':'馆务通知'}</p>
      <h1>{en?'The archive is resting':'档案库暂歇'}</h1>
      <p>{en?'Live records are temporarily unavailable. You can still draft an evidence card on this device.':'档案暂时无法联机读取。你仍可在这台设备上试排物证卡。'}</p>
      <blockquote>{en?'The Moon has craters. Potatoes have eyes. Perhaps the Moon is a potato.':'月面有坑，土豆有芽眼。月球也许就是一颗土豆。'}</blockquote>
      <small>{en?'Permanent museum example · Fictional theory':'馆藏固定示例 · 虚构歪理'}</small>
      <div className={styles.actions}><a href={'/'+locale+'/compose'}>{en?'Draft a card':'本地试排'}</a><a href={retryPath ?? '/'+locale}>{en?'Try the archive again':'重试联机'}</a></div>
    </article></main><SiteFooter locale={locale}/></>;
}
