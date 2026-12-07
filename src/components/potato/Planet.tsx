'use client';

import {useEffect,useRef,useState,type CSSProperties,type FormEvent} from 'react';
import {Art} from './Art';
import type {Locale} from '@/src/components/composer/draft';
import {orbitArt} from './prologue/orbit-art';

export type SproutWork = {
  id:string; subject:string; conclusion:string; reason?:string;
  credit:string; originalCredit:string; locale:string; originalLocale:string;
  translated:boolean; sample?:boolean;
};

export function Planet({items,locale,initial,unavailable,prologue = false}: {
  items:SproutWork[]; locale:Locale; initial?:string; unavailable:boolean; prologue?:boolean;
}) {
  const en = locale === 'en';
  const base = '/' + locale;
  const [card,setCard] = useState<SproutWork>(() => items.find(item => item.id === initial) ?? items[0]);
  const [expanded,setExpanded] = useState(Boolean(initial));
  const [load,setLoad] = useState<'ready'|'waiting'|'error'>('ready');
  const active = useRef<AbortController|null>(null);
  const details = useRef<HTMLElement>(null);
  const collection = useRef<HTMLFormElement>(null);
  const lastPin = useRef<HTMLButtonElement|null>(null);
  const focusCard = useRef(false);
  useEffect(() => () => active.current?.abort(),[]);
  useEffect(() => {
    if (focusCard.current && load !== 'waiting') {
      details.current?.focus({preventScroll:true});
      if (details.current && details.current.getBoundingClientRect().bottom > innerHeight) {
        details.current.scrollIntoView({block:'nearest',behavior:'instant'});
      }
      focusCard.current = false;
    }
  },[card,load,expanded]);

  async function select(event:FormEvent<HTMLFormElement>) {
    const button = (event.nativeEvent as SubmitEvent).submitter as HTMLButtonElement|null;
    const item = items.find(option => option.id === button?.value);
    if (!item) return;
    event.preventDefault();
    lastPin.current = button;
    active.current?.abort();
    const url = new URL(location.href);
    url.searchParams.set('eye',item.id);
    history.replaceState(history.state,'',url);
    focusCard.current = true;
    setExpanded(true);
    setCard(item);
    if (item.sample) {
      setLoad('ready');
      if (card === item && expanded) details.current?.focus();
      return;
    }
    setLoad('waiting');
    const request = new AbortController();
    active.current = request;
    try {
      const response = await fetch('/api/v1/works/' + item.id + '?locale=' + locale,{
        cache:'no-store', signal:request.signal,
      });
      const {data} = await response.json();
      if (request.signal.aborted) return;
      if (!response.ok || data?.stampCode !== 'fiction' || typeof data.reason !== 'string') {
        setLoad('error');
        return;
      }
      setCard({
        ...item, conclusion:data.conclusion, reason:data.reason, credit:data.credit, locale:data.locale,
        originalCredit:data.originalCredit, originalLocale:data.originalLocale,
        translated:data.originalVersionId !== data.versionId,
      });
      setLoad('ready');
    } catch {
      if (!request.signal.aborted) setLoad('error');
    }
  }

  const source = base + '/works/' + card.id;
  const pins = <form ref={collection} className={prologue ? 'prologue-sprouts' : 'spud-sprouts'} method="get" action={base} onSubmit={select}>
        {prologue && <input type="hidden" name="preview" value="prologue"/>}
        {items.map((item,index) => {
          const bud = prologue ? orbitArt.buds[index] : undefined;
          const position = bud ? {
            '--pin-still-x': (bud[0] / orbitArt.width * 100) + '%',
            '--pin-still-y': (bud[1] / orbitArt.height * 100) + '%',
          } as CSSProperties : undefined;
          return <button key={item.id} type="submit" value={item.id} name="eye" style={position}
            data-sprout={index} data-prologue-sprout={prologue ? index : undefined}
            aria-pressed={card.id === item.id && (!prologue || expanded)} aria-controls="sprout-card"
            aria-label={(en ? 'Sprout ' : '芽点 ') + (index + 1) + ' · ' + item.subject}>
            {!prologue && <span className="spud-sprout-dot" aria-hidden="true"/>}
            <span className={prologue ? 'prologue-whisper' : 'spud-bubble'}
              aria-hidden="true" lang={item.locale}>{item.conclusion.slice(0,78)}</span>
          </button>;
        })}
      </form>
  function closeCard() {
    active.current?.abort();
    focusCard.current = false;
    setExpanded(false);
    const url = new URL(location.href);
    url.searchParams.delete('eye');
    history.replaceState(history.state,'',url);
    const trigger = lastPin.current ?? collection.current?.querySelector<HTMLButtonElement>('button[aria-pressed="true"]');
    trigger?.focus({preventScroll:true});
  }

  return <div className={prologue ? 'prologue-planet' : 'spud-planet'} data-prologue-reading={prologue ? expanded : undefined}>
    {prologue ? pins : <>
      <p className="spud-orbit-hint"><span aria-hidden="true">✦</span> {en ? 'Poke a sprout. Get a theory.' : '戳一下会亮的芽'}</p>
      <Art scene="universe">{pins}</Art>
    </>}
    <article id="sprout-card" className={prologue ? 'prologue-card' : 'spud-orbit-card'} data-testid="featured-card" tabIndex={-1}
      hidden={prologue && !expanded} onKeyDown={prologue ? event => {if (event.key === 'Escape') closeCard();} : undefined}
      aria-labelledby="sprout-title" ref={details} data-expanded={expanded}>
      {prologue && card.sample && <div className="spud-orbit-tag">{en ? 'House example' : '站方示例'}</div>}
      {!prologue && <div className="spud-orbit-tag"><span aria-hidden="true">✷ </span>{unavailable ?
        en ? 'Offline · house example' : '离线 · 站方示例' :
        card.sample ? en ? 'House example' : '站方示例' : en ? 'A potato theory' : '一条土豆歪理'}</div>}
      <h2 id="sprout-title" lang={card.locale}>{card.conclusion}</h2>
      {load === 'waiting' && <p role="status">{en ? 'Turning the card over…' : '等一下，卡片翻过来了……'}</p>}
      {load === 'error' && <p role="status">{en ? 'This sprout is quiet for now.' : '这颗芽暂时没话说。'}{' '}
        <a href={base + '?' + (prologue ? 'preview=prologue&' : '') + 'eye=' + card.id}>{en ? 'Try again' : '再戳一次'}</a></p>}
      {load === 'ready' && <>
        {card.reason && <p className="spud-orbit-reason" lang={card.locale}>{card.reason}</p>}
        <p className="spud-orbit-credit">{en ? 'By' : '作者'} · <span lang={card.originalLocale}>{card.originalCredit}</span>
          {card.translated && <> · {en ? 'Translated by' : '译者'} · <span lang={card.locale}>{card.credit}</span></>}
        </p>
        {!card.sample && <div className="spud-orbit-links">
          <a href={source}>{en ? 'Open the work' : '去看作品'} <span aria-hidden="true">↗</span></a>
          {card.translated && <a href={source + '?view=original'}>{en ? 'View original' : '看原文'}</a>}
        </div>}
      </>}
      {prologue && <button className="prologue-card-close" type="button" onClick={closeCard}
        aria-label={en ? 'Close the theory' : '合上歪理卡'}>{en ? 'Close' : '收起'} <span aria-hidden="true">×</span></button>}
    </article>
  </div>;
}
