'use client';

import {useEffect,useRef} from 'react';
import {Planet,type SproutWork} from '../Planet';
import {useGodQuestions} from '../useGodQuestions';
import {orbitArt} from './orbit-art';
import styles from './prologue.module.css';

const art = '/art/prologue/';
const cast = ['fingerling','pip','sweet'] as const;
const reduceMotion = '(prefers-reduced-motion: reduce)';
const reactions = [
  ['rotate(-5deg)','rotate(1.5deg)'],
  ['scaleY(.89)','translateY(-2.2%) scaleY(1.03)'],
  ['rotate(5deg)','rotate(-2.5deg)'],
];

function Questions({locale}: {locale: 'en'|'zh'}) {
  const en = locale === 'en';
  const speech = useGodQuestions();
  const controls = useRef<HTMLDivElement>(null);

  function ask(index: number) {
    speech.ask(index);
    const stage = controls.current?.closest('[data-prologue]');
    if (stage?.getAttribute('data-prologue-motion') !== 'moving') return;
    const god = stage.querySelector<HTMLElement>('[data-prologue-nod]');
    const speaker = stage.querySelector<HTMLElement>('[data-prologue-actor="' + index + '"]');
    for (const actor of [god,speaker]) actor?.getAnimations().forEach(animation => animation.cancel());
    speaker?.animate([
      {transform:'none'},
      {transform:reactions[index][0],offset:.34},
      {transform:reactions[index][1],offset:.60},
      {transform:'none'},
    ],{duration:490,easing:'ease-in-out'});
    god?.animate([
      {transform:'none'},
      {transform:'translate(-.35%, 1.3%) rotate(-2.3deg)',offset:.62},
      {transform:'none'},
    ],{duration:660,easing:'ease-in-out'});
  }

  return <div ref={controls} className={styles.dialogue}>
    <div className={styles.projection}>
      <div className={styles.bubbles}>
        {speech.picks.map((question,index) => <button key={question[0]} type="button"
          className={styles.bubble} data-prologue-question={index}
          aria-pressed={speech.answer === index} onClick={() => ask(index)}>
          {question[en ? 2 : 0]}
        </button>)}
      </div>
    </div>
    <div className={styles.questionFooter}>
      <div role="status" aria-atomic="true" className={styles.answer}>
        {speech.answer !== null && <div key={speech.reaction}>
          <p>{speech.picks[speech.answer][en ? 3 : 1]}</p>
          <span>{en ? 'Potato God · AI-generated script' : '土豆之神 · AI 生成的预写台词'}</span>
        </div>}
      </div>
      <button className={styles.rotateQuestions} type="button" onClick={speech.next}>
        {en ? 'New questions' : '换三个问题'}
      </button>
    </div>
  </div>;
}

export function Prologue({locale,items,initial,unavailable}: {
  locale:'zh'|'en'; items:SproutWork[]; initial?:string; unavailable:boolean;
}) {
  const en = locale === 'en';
  const root = useRef<HTMLElement>(null);
  const poster = useRef<HTMLImageElement>(null);

  useEffect(() => {
    if (!root.current) return;
    const stage = root.current;
    const preference = matchMedia(reduceMotion);
    let stop: (() => void)|undefined;
    let cancel = () => {};
    let revision = 0;

    function start() {
      cancel();
      stop?.();
      stop = undefined;
      const run = ++revision;
      if (preference.matches) return;
      const current = () => run === revision;

      async function load() {
        if (!current() || stage.getBoundingClientRect().top < -innerHeight * .7) return;
        const compact = matchMedia('(max-width: 720px)').matches || navigator.hardwareConcurrency <= 6;
        const canvas = document.createElement('canvas');
        const context = canvas.getContext('webgl2',{
          alpha:true, antialias:!compact, powerPreference:compact ? 'low-power' : 'default',
        });
        if (!context) return;
        performance.mark('prologue-scene-request');
        try {
          const {mountPrologue} = await import('./motion');
          if (!current()) return;
          const cleanup = await mountPrologue(stage,canvas,context,compact,current);
          if (current()) stop = cleanup;
          else cleanup?.();
        } catch {
          // The same scenes and controls are already present in the static layout.
        }
      }

      void poster.current?.decode().catch(() => {}).then(() => {
        if (!current()) return;
        const first = requestAnimationFrame(() => {
          const afterPaint = requestAnimationFrame(() => {
            if (!current()) return;
            if (typeof window.requestIdleCallback === 'function') {
              const idle = requestIdleCallback(() => {void load();},{timeout:1000});
              cancel = () => cancelIdleCallback(idle);
            } else {
              const timer = window.setTimeout(() => {void load();},0);
              cancel = () => window.clearTimeout(timer);
            }
          });
          cancel = () => cancelAnimationFrame(afterPaint);
        });
        cancel = () => cancelAnimationFrame(first);
      });
    }

    start();
    preference.addEventListener('change',start);
    return () => {
      revision++;
      cancel();
      stop?.();
      preference.removeEventListener('change',start);
    };
  },[]);

  return <main ref={root} className={styles.prologue} data-prologue data-prologue-motion="static">
    <a className={styles.skip} href="#ground">{en ? 'Skip to the questions' : '跳到地面提问'}</a>
    <div className={styles.track} data-prologue-track>
      <div className={styles.view} data-prologue-view aria-hidden="true">
        <div className={styles.projection}>
          <div className={styles.render} data-prologue-render/>
          <div className={styles.atmosphere}>
            <div className={styles.land}>
              <img data-art="field" alt="" draggable={false}/>
              <img className={styles.mound} data-art="mound" alt="" draggable={false}/>
              <div className={styles.godReveal}>
                <div className={styles.godRise}>
                  <img data-art="god" alt="" draggable={false}/>
                  <img className={styles.godFace} data-art="god" data-prologue-nod alt="" draggable={false}/>
                </div>
              </div>
              {cast.map((name,index) => <div key={name} className={styles.sprouting} data-rising={index}>
                <div className={styles.actorRise}>
                  <img data-art={name} data-prologue-actor={index} alt="" draggable={false}/>
                </div>
              </div>)}
            </div>
            <img className={styles.cloudVeil} data-art="clouds" alt="" draggable={false}/>
          </div>
        </div>
      </div>

      <section id="orbit" className={styles.orbit} aria-labelledby="prologue-title">
        <div className={styles.beat}>
          <div className={styles.projection}>
            <img ref={poster} className={styles.poster} src={orbitArt.poster} alt=""
              width={orbitArt.width} height={orbitArt.height} fetchPriority="high" draggable={false}/>
            <Planet prologue items={items} locale={locale} initial={initial} unavailable={unavailable}/>
          </div>
          <p className="museum-visually-hidden">{en ?
            'A potato hangs in space. Each sprout holds a theory you can open.' :
            '一颗大土豆悬在星空里。每颗芽都有一条可以打开的歪理。'}</p>
          <div className={styles.title}>
            <h1 id="prologue-title">{en ? 'Everything is a potato.' : '万物皆是土豆。'}</h1>
            <span className={styles.discovery}>{en ? 'Touch a sprout' : '碰一碰芽'}</span>
            <a href="#descent" className={styles.follow}>{en ? 'Dive below' : '往下飞'} <span aria-hidden="true">↓</span></a>
          </div>
        </div>
      </section>

      <section className={styles.descent} aria-labelledby="descent-title">
        <span id="descent" className={styles.diveAnchor}/>
        <h2 id="descent-title" className="museum-visually-hidden">{en ? 'Through the clouds' : '穿过云层'}</h2>
        <div className={styles.beat}>
          <div className={styles.projection}>
            <img className={styles.poster} src={art + 'field.webp'} alt="" width={1672}
              height={941} loading="lazy" draggable={false}/>
          </div>
        </div>
      </section>

      <section id="ground" className={styles.ground} aria-labelledby="ground-title" tabIndex={-1}>
        <h2 id="ground-title" className="museum-visually-hidden">{en ? 'The Potato God rises' : '土豆之神破土而出'}</h2>
        <div className={styles.beat}>
          <div className={styles.projection}>
            <img className={styles.poster} src={art + 'arrival.webp'} alt="" width={1672}
              height={941} loading="lazy" draggable={false}/>
          </div>
          <p className="museum-visually-hidden">{en ? 'Three little potatoes surface and look up at the god.' : '三颗小土豆从泥里冒出来，抬头等神回答。'}</p>
          <Questions locale={locale}/>
        </div>
      </section>
    </div>
    <footer className={styles.footer}>
      <a href="#orbit">{en ? 'Back to space' : '回到太空'} <span aria-hidden="true">↑</span></a>
      <a href={'/' + locale + '/monday'}>{en ? 'The Potato on the Plate' : '去看盘中之物'} <span aria-hidden="true">↗</span></a>
      <a href={(en ? '/zh' : '/en') + '?preview=prologue'} lang={en ? 'zh-CN' : 'en'}>{en ? '中文' : 'English'}</a>
    </footer>
  </main>;
}
