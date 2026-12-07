'use client';

import {useEffect,useRef,useState,type CSSProperties,type MouseEvent,type PointerEvent} from 'react';
import {Character} from './Character';
import {cast,expressionNames,expressions,stageOrder,type CastId,type Expression} from './cast';
import type {AtlasLocale} from '@/src/content/specimens';

type Reaction = {id:CastId; pose:Expression; count:number; x:number};

export function CastStage({locale}: {locale:AtlasLocale}) {
  const en = locale === 'en';
  const [last,setLast] = useState<Reaction|null>(null);
  const [paused,setPaused] = useState(false);
  const counts = useRef<Partial<Record<CastId,number>>>({});
  const frame = useRef(0);
  useEffect(() => () => cancelAnimationFrame(frame.current),[]);

  function react(id:CastId,event:MouseEvent<HTMLButtonElement>) {
    const count = counts.current[id] ?? 0;
    counts.current[id] = count + 1;
    const actor = event.currentTarget.getBoundingClientRect();
    const scene = event.currentTarget.closest('.cast-stage')!.getBoundingClientRect();
    const x = (actor.left + actor.width / 2 - scene.left) / scene.width * 100;
    const pose = expressions[(expressions.indexOf(cast[id].reaction) + count) % expressions.length];
    setLast({id,pose,count:count + 1,x});
  }

  function look(event:PointerEvent<HTMLDivElement>) {
    if (event.pointerType === 'touch' || paused || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const {clientX,clientY,currentTarget} = event;
    cancelAnimationFrame(frame.current);
    frame.current = requestAnimationFrame(() => {
      const actors = Array.from(currentTarget.querySelectorAll<HTMLElement>('[data-performer]')).map(actor => ({
        actor, box:actor.getBoundingClientRect(),
      }));
      for (const {actor,box} of actors) {
        const x = Math.max(-3.6,Math.min(3.6,(clientX - box.left - box.width / 2) / 64));
        const y = Math.max(-2.5,Math.min(2.5,(clientY - box.top - box.height / 2) / 84));
        actor.style.setProperty('--look-x',x + 'px');
        actor.style.setProperty('--look-y',y + 'px');
      }
    });
  }

  function resetGaze(event:PointerEvent<HTMLDivElement>) {
    cancelAnimationFrame(frame.current);
    event.currentTarget.querySelectorAll<HTMLElement>('[data-performer]').forEach(actor => {
      actor.style.removeProperty('--look-x');
      actor.style.removeProperty('--look-y');
    });
  }

  return <div className="cast-stage" data-paused={paused} onPointerMove={look} onPointerLeave={resetGaze}>
    <svg className="cast-set" viewBox="0 0 1200 500" preserveAspectRatio="none" aria-hidden="true">
      <circle cx="926" cy="93" r="171" fill="#f8d983"/>
      <path d="M0 326Q166 236 376 300T776 299T1200 276V500H0Z" fill="#f3cb78"/>
      <path d="M0 374Q226 322 477 358T911 353T1200 346V500H0Z" fill="#e9aa67"/>
      <path d="M0 425Q209 402 497 420T915 412T1200 406V500H0Z" fill="#de9259"/>
      <path d="M0 430Q209 408 497 425T915 418T1200 411" fill="none" stroke="#c37650" strokeWidth="2.5"/>
      <path d="M25 339l16-15m-6 17 26-6m1052-25 12-14m-2 16 23-8M124 458l21-3m946-10 16 2"
        stroke="#c37650" strokeLinecap="round" strokeWidth="3"/>
      <path d="M106 118Q137 89 160 119Q184 93 205 122M1048 170Q1075 143 1094 171"
        fill="none" stroke="#faefb6" strokeWidth="4" strokeLinecap="round"/>
      <path d="M98 292h11m-5.5-5.5v11M1100 226h14m-7-7v14M561 190h10m-5-5v10"
        stroke="#ffefb8" strokeWidth="2.6" strokeLinecap="round"/>
    </svg>
    <button className="cast-motion" type="button" aria-pressed={paused} onClick={() => setPaused(!paused)}>
      <span className={paused ? 'cast-motion-play' : 'cast-motion-pause'} aria-hidden="true"/>
      {paused ? en ? 'Resume idle motion' : '继续待机动作' : en ? 'Pause idle motion' : '暂停待机动作'}
    </button>
    <div className="cast-status" role="status" aria-live="polite" style={{'--speaker':(last?.x ?? 50) + '%'} as CSSProperties}>
      {last && <div className="cast-quote" key={last.id + last.count}>
        <span className="museum-visually-hidden">{cast[last.id].name[locale]}，{expressionNames[last.pose][locale]}。</span>
        {cast[last.id].line[locale]}
      </div>}
    </div>
    <div className="cast-cast" role="group" aria-label={en ? 'The seven performers' : '七位角色'}>
      {stageOrder.map(id => {
        const role = cast[id];
        const active = last?.id === id;
        return <button key={id} className="cast-performer" type="button" data-performer={id} data-speaking={active}
          data-pose={active ? last.pose : 'rest'} onClick={event => react(id,event)}>
          <span className="cast-figure">
            <Character key={active ? last.count : 0} id={id} pose={active ? last.pose : 'rest'}/>
          </span>
          <span className="cast-name">{role.name[locale]}</span>
        </button>;
      })}
    </div>
  </div>;
}
