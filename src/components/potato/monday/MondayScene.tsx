'use client';

import {useEffect, useRef, useState} from 'react';
import styles from './monday.module.css';

const art = '/art/monday/';
const painting = {
  src: art + 'painting.webp',
  srcSet: art + 'painting-1100.webp 1100w, ' + art + 'painting.webp 1672w',
  sizes: '(max-width: 680px) 150vw, 100vw',
  width: 1672,
  height: 941,
  draggable: false,
} as const;
const motionPreference = '(prefers-reduced-motion: reduce)';

const scripts = {
  zh: {
    heading: '盘中之物',
    description: '云层之下，两只手伸向石桌上盘中的小土豆。右侧披着长袍的是土豆之神。',
    flip: '把土豆翻过来',
    loading: '画面正在加载',
    reload: '画面加载失败，重新加载',
    replay: '重来一次',
    reveal: '土豆露出浅黄色切面。土豆之神说：',
    line: '就叫它星期一吧。',
  },
  en: {
    heading: 'The Potato on the Plate',
    description: 'Two hands reach across the clouds toward a small potato on a plate. On the right, the Potato God wears a robe.',
    flip: 'Turn the potato over',
    loading: 'Loading the painting',
    reload: 'The painting could not load. Reload.',
    replay: 'Start over',
    reveal: 'The potato reveals its pale cut face. The Potato God says: ',
    line: 'Let us call it Monday.',
  },
};

type Moment = 'ready' | 'loading' | 'turning' | 'spoken' | 'unavailable';

export function MondayScene({locale}: {locale: 'zh' | 'en'}) {
  const copy = scripts[locale];
  const [moment, setMoment] = useState<Moment>('ready');
  const canvas = useRef<HTMLDivElement>(null);
  const decoding = useRef(false);
  const busy = moment === 'loading' || moment === 'turning';

  useEffect(() => {
    if (moment !== 'turning') return;
    const preference = window.matchMedia(motionPreference);
    const settle = () => {
      if (preference.matches) setMoment('spoken');
    };
    preference.addEventListener('change', settle);
    settle();
    return () => preference.removeEventListener('change', settle);
  }, [moment]);

  async function interact() {
    if (busy || decoding.current || !canvas.current) return;
    if (moment === 'spoken') {
      setMoment('ready');
      return;
    }
    if (moment === 'unavailable') {
      window.location.reload();
      return;
    }

    // All the painted pieces must be ready before the first frame of the turn.
    decoding.current = true;
    setMoment('loading');
    try {
      const layers = Array.from(canvas.current.querySelectorAll('img'));
      await Promise.all(layers.map(layer => layer.decode()));
      setMoment(window.matchMedia(motionPreference).matches ? 'spoken' : 'turning');
    } catch {
      setMoment('unavailable');
    } finally {
      decoding.current = false;
    }
  }

  const action = moment === 'spoken' ? copy.replay : moment === 'loading' ? copy.loading
    : moment === 'unavailable' ? copy.reload : copy.flip;

  return <main className={styles.stage} data-monday-moment={moment}>
    <h1 className="museum-visually-hidden">{copy.heading}</h1>
    <div className={styles.theater}>
      <div className={styles.shot}>
        <div className={styles.canvas} ref={canvas}>
          <img className={styles.painting} {...painting} alt={copy.description} fetchPriority="high"/>
          <img className={styles.god} {...painting} alt="" decoding="async"
            onAnimationEnd={() => setMoment(current => current === 'turning' ? 'spoken' : current)}/>
          <img className={`${styles.plate} ${styles.empty}`} src={art + 'empty-plate.webp'} alt="" decoding="async" draggable={false}/>
          <div className={styles.rollLayer} aria-hidden="true">
            <span className={styles.shadow}/>
            <div className={styles.roll}>
              <img className={styles.skin} src={art + 'skin.webp'} alt="" decoding="async" draggable={false}/>
              <img className={styles.cut} src={art + 'cut.webp'} alt="" decoding="async" draggable={false}/>
            </div>
          </div>
          <img className={`${styles.plate} ${styles.landed}`} src={art + 'turned-plate.webp'} alt="" decoding="async" draggable={false}/>
        </div>
      </div>
      <button className={styles.potato} type="button" aria-disabled={busy} onClick={interact}>
        <span className={styles.cue}>{action}</span>
      </button>
      <div className={styles.subtitles} role="status" aria-atomic="true">
        {moment === 'spoken' && <p className={styles.line}>
          <span className="museum-visually-hidden">{copy.reveal}</span>
          {copy.line}
        </p>}
      </div>
    </div>
  </main>;
}
