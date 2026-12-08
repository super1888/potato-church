'use client';

import {useRef,useState,type CSSProperties,type ReactNode} from 'react';
import type {useTheoryCard} from '../useTheoryCard';
import type {usePotatoGrowth} from '../usePotatoGrowth';
import {nodOnStage,reactOnStage} from './stage-reactions';
import styles from './continuation.module.css';

const propsArt = '/art/prologue/story/';

type Card = ReturnType<typeof useTheoryCard>;
type Growth = ReturnType<typeof usePotatoGrowth>;
type Scene = 'catch' | 'reply' | 'kitchen' | 'growth' | 'circle';

function Pot({open}: {open:boolean}) {
  return <div className={styles.pot} data-stage-pot data-open={open} aria-hidden="true">
    <img className={styles.bowl} src={propsArt + 'pot.webp'} alt="" draggable={false} loading="lazy"/>
    <img className={styles.mash} src={propsArt + 'mash.webp'} alt="" draggable={false} loading="lazy"/>
    <img className={styles.lid} src={propsArt + 'lid.webp'} alt="" draggable={false} loading="lazy"/>
    <i className={styles.steam}/>
  </div>;
}

const sproutPositions = [
  [51,21,0,1],
  [32,35,-27,.72],
  [68,28,34,.79],
  [54,1,13,.83],
  [20,26,-49,.59],
  [79,22,53,.63],
];

function Pip({level}: {level:number}) {
  const shoots = Math.min(sproutPositions.length,level);
  const size = 1 + level * .067;
  return <div className={styles.pip} data-stage-pip data-level={level + 1} aria-hidden="true"
    style={{'--pip-size':size} as CSSProperties}>
    <img className={styles.pipBody} src={propsArt + 'pip-mark.webp'} alt="" draggable={false} loading="lazy"/>
    {sproutPositions.slice(0,shoots).map(([x,y,angle,scale],index) =>
      <img key={index} className={styles.leaf} src={propsArt + 'shoot.webp'} alt="" draggable={false} loading="lazy"
        style={{left:x + '%',top:y + '%',rotate:angle + 'deg',scale:scale * (.74 + level * .037)}}/>)}
  </div>;
}

function Seed() {
  return <img className={styles.seed} data-stage-seed src={propsArt + 'shoot.webp'} alt="" draggable={false} loading="lazy"/>;
}

export function PlotArt({card,open,level,locale}: {card:Card; open:boolean; level:number; locale:'zh'|'en'}) {
  return <>
    <div className={styles.heldPaper} data-stage-paper aria-hidden="true">
      <div className={styles.paperSkin}>
        <div className={styles.carriedInk}>
          {card.flipped ? <p>{card.back}</p> : <><strong>{card.subject}</strong><p>{card.statement}</p></>}
        </div>
      </div>
    </div>
    <p className={styles.throwLine} aria-hidden="true">{locale === 'en' ? 'Here. Write one.' : '给。你也写一句。'}</p>
    <p className={styles.gatherLine} aria-hidden="true">{locale === 'en' ? 'Squeeze in. We saved you a spot.' : '挤一挤，给你留了个位。'}</p>
    <div className={styles.backdrop} aria-hidden="true">
      <Pot open={open}/>
      <Pip level={level}/>
    </div>
    <div className={`${styles.backdrop} ${styles.spaceBackdrop}`} aria-hidden="true">
      <Seed/>
    </div>
  </>;
}

function Beat({name,title,children,staticProp}: {
  name:Scene; title:string; children:ReactNode; staticProp?:ReactNode;
}) {
  const finale = name === 'circle';
  return <section id={name} className={styles.chapter} data-plot-chapter={name} tabIndex={-1} aria-labelledby={name + '-heading'}
    onFocus={event => {
      const chapter = event.currentTarget;
      if (event.target === chapter || !event.target.matches(':focus-visible') ||
          !chapter.closest('[data-prologue-motion="moving"]')) return;
      const bounds = chapter.getBoundingClientRect();
      if (bounds.top > 0 || bounds.bottom < innerHeight) chapter.scrollIntoView({block:'start',behavior:'instant'});
    }}>
    <h2 id={name + '-heading'} className="museum-visually-hidden">{title}</h2>
    <div className={styles.beat}>
      <div className={`${styles.backdrop} ${styles.still}`} aria-hidden="true">
        <img className={styles.stillPainting} alt="" draggable={false} loading="lazy"
          src={finale ? '/art/prologue/orbit.webp' : '/art/prologue/arrival.webp'}/>
        {staticProp}
      </div>
      {children}
    </div>
  </section>;
}

function MoveOn({href,children}: {href:string; children:ReactNode}) {
  return <a className={styles.moveOn} href={'#' + href}>{children} <span aria-hidden="true">↓</span></a>;
}

export function Continuation({card,growth,open,togglePot,ranks,signedIn,locale}: {
  card:Card; growth:Growth; open:boolean; togglePot:()=>void; ranks:string[]; signedIn:boolean; locale:'zh'|'en';
}) {
  const en = locale === 'en';
  const [turn,setTurn] = useState(0);
  const lastTyped = useRef(-Infinity);
  const replies = en ? [
    `I showed “${card.subject}” your card.`,
    'Well? Did it sprout?',
    'No. It asked for another copy.',
    'Good. It’s a potato with a printer.',
  ] : [
    `我给「${card.subject}」看了这张卡。`,
    '怎么说？发芽了吗？',
    '没有，它说还要一份复印件。',
    '那是颗会用打印机的土豆。',
  ];
  const firstSpeaker = turn % 2 === 0;
  const join = '/' + locale + (signedIn ? '/compose' : '/login');

  return <>
    <Beat name="catch" title={en ? 'Catch the theory card' : '接住歪理卡'}>
      <div className={styles.editor} data-stage-editor>
        <div className={styles.paperPivot} data-back={card.flipped}>
          <div className={`${styles.paperSkin} ${styles.paperFront}`} aria-hidden={card.flipped}>
            <textarea id="stage-subject" maxLength={72} value={card.input} disabled={card.flipped}
              aria-label={en ? 'What should we turn into a potato?' : '把什么变成土豆？'}
              placeholder={en ? 'Write anything here' : '随便写一样东西'} rows={2} onChange={event => {
                card.write(event.target.value);
                const now = performance.now();
                if (now - lastTyped.current > 380) {
                  lastTyped.current = now;
                  const stage = event.currentTarget.closest('[data-prologue]');
                  reactOnStage(stage,0);
                  reactOnStage(stage,1,110);
                  reactOnStage(stage,2,245);
                  nodOnStage(stage);
                }
              }}/>
            {card.input.trim() && <p>{card.statement}</p>}
          </div>
          <div className={`${styles.paperSkin} ${styles.paperBack}`} aria-hidden={!card.flipped}>
            <p>{card.back}</p>
          </div>
        </div>
        <div className={styles.paperActions}>
          <button type="button" onClick={card.flip} aria-pressed={card.flipped}>
            {card.flipped ? en ? 'Front' : '翻回正面' : en ? 'Flip it' : '翻个面'}
          </button>
          <button type="button" onClick={() => void card.save()}>{en ? 'Save image' : '保存图片'}</button>
          <a href={card.compose} onClick={card.carry}>{en ? 'Take it to publish' : '带去发表'} <span aria-hidden="true">↗</span></a>
        </div>
        <p role="status" className={styles.saved}>{card.status}</p>
      </div>
      <MoveOn href="reply">{en ? 'Show Fry' : '给薯条仔看看'}</MoveOn>
    </Beat>

    <Beat name="reply" title={en ? 'Pass the card' : '把话接下去'}>
      <div className={styles.caption} data-stage-reply data-speaker={firstSpeaker ? 'fry' : 'pip'}>
        <p role="status" aria-atomic="true">
          <small>{firstSpeaker ? en ? 'Fry' : '薯条仔' : en ? 'Pip' : '小不点'}</small>
          {replies[turn]}
        </p>
        <button type="button" onClick={event => {
          setTurn((turn + 1) % replies.length);
          reactOnStage(event.currentTarget.closest('[data-prologue]'),firstSpeaker ? 1 : 0);
        }}>{turn === replies.length - 1 ? en ? 'From the top' : '再来一轮' : en ? 'Pass it back' : '接一句'}</button>
      </div>
      <MoveOn href="kitchen">{en ? 'What was that?' : '哪儿扑通一声'}</MoveOn>
    </Beat>

    <Beat name="kitchen" title={en ? 'The potato kitchen' : '泥泥下了锅'} staticProp={<Pot open={open}/>}>
      <div className={styles.backdrop}>
        <button className={styles.potTarget} type="button" onClick={togglePot} aria-expanded={open}
          aria-controls="stage-recipe">
          <span>{open ? en ? 'Put the lid back' : '盖回去' : en ? 'Lift the lid' : '掀开锅盖'}</span>
        </button>
      </div>
      <div className={styles.caption} data-stage-kitchen>
        <p hidden={open}>{en ? 'Mash? Are you in there?' : '泥泥，你在锅里吗？'}</p>
        <div id="stage-recipe" hidden={!open}>
          <p>{en ? 'Mash, now in kopytka form.' : '泥泥，现已成为波兰土豆团子。'}</p>
          <a href="https://culture.pl/en/article/the-world-of-polish-dumplings" target="_blank" rel="noreferrer">
            {en ? 'Where the dish comes from' : '这道菜的来历'} <span aria-hidden="true">↗</span>
          </a>
        </div>
      </div>
      <MoveOn href="growth">{en ? 'Look at Pip' : '小不点在干嘛'}</MoveOn>
    </Beat>

    <Beat name="growth" title={en ? 'Ten stages of growing up' : '小不点的十阶成长'} staticProp={<Pip level={growth.level}/>}>
      <div className={styles.caption} data-stage-growth>
        <p role="status">{ranks[growth.level]}</p>
        <input type="range" min={0} max={ranks.length - 1} value={growth.level}
          aria-label={en ? 'Potato level' : '土豆阶位'} aria-valuetext={ranks[growth.level]}
          onChange={event => growth.seek(Number(event.target.value))}/>
        <button type="button" onClick={growth.play}>
          {growth.reduced ? en ? 'Next level' : '看下一阶'
            : growth.playing ? en ? 'Pause' : '暂停一下' : en ? 'Watch it grow' : '看它长大'}
        </button>
      </div>
      <MoveOn href="circle">{en ? 'Come closer' : '他们围过来了'}</MoveOn>
    </Beat>

    <Beat name="circle" title={en ? 'Your sprout' : '给你留了一个芽眼'} staticProp={<Seed/>}>
      <div className={`${styles.caption} ${styles.finale}`} data-stage-finale>
        <p>{en ? 'That one’s you.' : '这颗芽是你。'}</p>
        <a href={join} className={styles.join} onClick={signedIn ? card.carry : undefined}>
          {signedIn ? en ? 'Start creating' : '去创作' : en ? 'Count me in' : '算我一个'}
          <span aria-hidden="true"> ↗</span>
        </a>
      </div>
    </Beat>
  </>;
}
