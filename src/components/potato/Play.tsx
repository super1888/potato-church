'use client';

import {useEffect,useRef,useState,type MouseEvent} from 'react';
import {Art} from './Art';
import {questions} from './questions';
import {blankDraft,draftKey,fields,readDraft,writeDraftRevision,type Locale} from '@/src/components/composer/draft';

type PlayProps = {locale:Locale};

export function AskGod({locale}:PlayProps) {
  const en = locale === 'en';
  const [batch,setBatch] = useState(0);
  const [answer,setAnswer] = useState<number|null>(null);
  const [reaction,setReaction] = useState(0);
  const picks = questions.slice(batch * 3,batch * 3 + 3);
  return <div className="spud-scene-inner spud-god-inner">
    <div className="spud-copy">
      <p className="spud-kicker"><span aria-hidden="true">✦</span> {en ? 'The Potato God arrives' : '土豆之神降临'}</p>
      <h2 id="god-title">{en ? <>Go on.<br/>Ask the god.</> : <>问吧，<br/>祂可认真了。</>}</h2>
      <p>{en ? 'Pick a little potato’s question.' : '点一只小土豆，听祂怎么说。'}</p>
      <button className="spud-btn spud-btn--outline" type="button" onClick={() => {
        setBatch((batch + 1) % (questions.length / 3));
        setAnswer(null);
      }}>{en ? 'New questions' : '换三个问题'} <span aria-hidden="true">⟳</span></button>
      <div className="spud-answer" role="status" aria-live="polite">
        {answer !== null && <>
          <span>{en ? 'Potato God · AI-generated script' : '土豆之神 · AI 生成的预写台词'}</span>
          <p key={reaction}>{picks[answer][en ? 3 : 1]}</p>
        </>}
      </div>
    </div>
    <Art scene="god" pose={reaction}>
      <div className="spud-questions">
        {picks.map((question,index) => <button type="button" key={question[0]}
          aria-pressed={answer === index} onClick={() => {setAnswer(index);setReaction(value => value + 1);}}>
          {question[en ? 2 : 0]}
        </button>)}
      </div>
    </Art>
  </div>;
}

export function CardPlay({locale}:PlayProps) {
  const en = locale === 'en';
  const sample = en ? 'My alarm clock' : '闹钟';
  const [input,setInput] = useState('');
  const [flipped,setFlipped] = useState(false);
  const [status,setStatus] = useState('');
  const saving = useRef(false);
  const subject = input.trim() || sample;
  const statement = en ? 'Therefore, it’s a potato too.' : '所以，它也是土豆。';
  const back = en ? 'It exists. Potatoes exist. Case closed.' : '它存在，土豆也存在。这不就对上了？';
  const compose = '/' + locale + '/compose';

  async function carry(event:MouseEvent<HTMLAnchorElement>) {
    if (!input.trim() || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey || !navigator.locks) return;
    event.preventDefault();
    try {
      await navigator.locks.request(draftKey,() => {
        const current = localStorage.getItem(draftKey);
        const draft = readDraft(current,locale);
        if (fields.some(field => draft[field]) || draft.intent) return;
        writeDraftRevision(localStorage,current,{
          ...blankDraft(locale), id:crypto.randomUUID(), subject,
          conclusion:en ? 'So ' + subject + ' is a potato too.' : '所以，' + subject + '也是土豆。',
        },crypto.randomUUID());
      });
    } catch { /* The existing composer can still be opened when browser storage is unavailable. */ }
    location.assign(compose);
  }

  async function save() {
    if (saving.current) return;
    saving.current = true;
    try {
      const {saveCard} = await import('./save-card');
      await saveCard({subject,statement,back,flipped,en});
      setStatus(en ? 'Your potato card is ready to save.' : '歪理卡已出炉，快收好！');
    } catch {
      setStatus(en ? 'The card wouldn’t save. Try again.' : '这张卡没能保存，再试一下吧。');
    } finally { saving.current = false; }
  }

  return <div className="spud-scene-inner">
    <div className="spud-copy">
      <p className="spud-kicker"><span aria-hidden="true">✦</span> {en ? 'Playground · Theory cards' : '游乐场 · 歪理卡'}</p>
      <h2 id="make-title">{en ? <>Say anything.<br/>We’ll potato it.</> : <>随便说一个，<br/>都能变土豆。</>}</h2>
      <label className="spud-field" htmlFor="potato-subject">{en ? 'What should we turn into a potato?' : '把什么变成土豆？'}</label>
      <input id="potato-subject" value={input} maxLength={72} placeholder={sample} onChange={event => {
        setInput(event.target.value);setFlipped(false);setStatus('');
      }}/>
      <div className="spud-play-actions">
        <button className="spud-btn" type="button" aria-pressed={flipped} onClick={() => setFlipped(!flipped)}>
          {flipped ? en ? 'Back to the front' : '翻回正面' : en ? 'Flip the card' : '翻个面'} <span aria-hidden="true">⤾</span>
        </button>
        <button className="spud-btn spud-btn--outline" type="button" onClick={() => void save()}>
          {en ? 'Save image' : '保存图片'} <span aria-hidden="true">↓</span>
        </button>
      </div>
      <a className="spud-text-link" href={compose} onClick={carry}>{en ? 'Take it to the studio' : '带去发表'} ↗</a>
      <p className="spud-action-status" role="status">{status}</p>
    </div>
    <div className="spud-flip-wrap">
      <div className="spud-flip" data-flipped={flipped}>
        <div className="spud-card-face spud-card-front" aria-hidden={flipped}>
          <span className="spud-card-mark">{en ? 'POTATO THEORY' : '土豆歪理'}</span>
          <div className="spud-card-subject">{subject}</div>
          <Art scene="card" pose={input.length}/>
          <strong>{statement}</strong>
        </div>
        <div className="spud-card-face spud-card-back" aria-hidden={!flipped}>
          <span className="spud-card-mark">{en ? 'The reasoning' : '背面的歪理'}</span>
          <span className="spud-card-emblem" aria-hidden="true">✹</span>
          <strong>{back}</strong>
        </div>
      </div>
    </div>
  </div>;
}

const banter = {
  zh:['月亮有坑，所以月亮是土豆。','那月牙呢？','是被我咬了一口的土豆。','你下次能不能给我留一口？'],
  en:['The moon has craters. It’s a potato.','What about the crescent?','That’s a potato I took a bite out of.','Could you save me a bite next time?'],
};

export function ReplyPlay({locale}:PlayProps) {
  const en = locale === 'en';
  const [turn,setTurn] = useState(0);
  return <div className="spud-scene-inner">
    <div className="spud-copy">
      <p className="spud-kicker"><span aria-hidden="true">✦</span> {en ? 'Playground · Pass it on' : '游乐场 · 接话'}</p>
      <h2 id="reply-title">{en ? <>Pass the theory.<br/>See what grows.</> : <>你的歪理，<br/>我帮你接上。</>}</h2>
      <button className="spud-btn" type="button" onClick={() => setTurn((turn + 1) % banter[locale].length)}>
        {turn === 3 ? en ? 'Start again' : '再来一轮' : en ? 'Pass it on' : '我来接一句'} <span aria-hidden="true">↗</span>
      </button>
    </div>
    <Art scene="reply" pose={turn}>
      <div className="spud-dialogue" aria-live="polite">
        {banter[locale].slice(Math.max(0,turn - 1),turn + 1).map((line,index) => {
          const side = (Math.max(0,turn - 1) + index) % 2;
          return <p key={line} data-side={side}>
            <span className="museum-visually-hidden">{en ? side ? 'Peel: ' : 'Sprout: ' : side ? '小皮：' : '小芽：'}</span>{line}
          </p>;
        })}
      </div>
    </Art>
  </div>;
}

export function CookPlay({locale}:PlayProps) {
  const en = locale === 'en';
  const [open,setOpen] = useState(false);
  return <div className="spud-scene-inner">
    <div className="spud-copy">
      <p className="spud-kicker"><span aria-hidden="true">✦</span> {en ? 'Playground · Kitchen' : '游乐场 · 厨房'}</p>
      <h2 id="cook-title">{en ? <>Someone actually<br/>cooked the joke.</> : <>有人真把梗，<br/>做成了菜。</>}</h2>
      <button className="spud-btn" type="button" aria-expanded={open} aria-controls="potato-recipe"
        onClick={() => setOpen(!open)}>{open ? en ? 'Put the lid back' : '盖回去' : en ? 'Lift the lid' : '掀开锅盖'} <span aria-hidden="true">✷</span></button>
      <div className="spud-recipe" id="potato-recipe" hidden={!open}>
        <strong>{en ? 'Kopytka · Polish potato dumplings' : '波兰土豆团子 · Kopytka'}</strong>
        <p>{en ? 'Mash boiled potatoes, add flour and egg, cut into little pillows and boil until they float.' : '煮熟的土豆压成泥，加面粉和鸡蛋，切成小枕头。下锅，浮起来就捞。'}</p>
        <a className="spud-text-link" href="https://culture.pl/en/article/the-world-of-polish-dumplings">{en ? 'Read about kopytka' : '这道菜的来历'} ↗</a>
      </div>
    </div>
    <Art scene="cook" pose={open ? 1 : 0}>
      {open && <span className="spud-cook-pop" aria-hidden="true">✷</span>}
    </Art>
  </div>;
}

export function GrowPlay({locale,ranks}:PlayProps & {ranks:string[]}) {
  const en = locale === 'en';
  const [level,setLevel] = useState(0);
  const [playing,setPlaying] = useState(false);
  const [reduced,setReduced] = useState(false);
  useEffect(() => {
    const motion = matchMedia('(prefers-reduced-motion: reduce)');
    const update = () => {setReduced(motion.matches);if (motion.matches) setPlaying(false);};
    update();
    motion.addEventListener('change',update);
    return () => motion.removeEventListener('change',update);
  },[]);
  useEffect(() => {
    if (!playing) return;
    if (level === ranks.length - 1) {setPlaying(false);return;}
    const timer = setTimeout(() => setLevel(level + 1),660);
    return () => clearTimeout(timer);
  },[playing,level,ranks.length]);
  return <div className="spud-scene-inner">
    <div className="spud-copy">
      <p className="spud-kicker"><span aria-hidden="true">✦</span> {en ? 'Playground · Growing up' : '游乐场 · 成长'}</p>
      <h2 id="grow-title">{en ? <>From a bit muddy<br/>to a bit mighty.</> : <>一颗土豆，<br/>能长成啥样？</>}</h2>
      <p className="spud-level" role="status">Lv. {level + 1} <strong>{ranks[level]}</strong></p>
      <input type="range" min={0} max={ranks.length - 1} value={level}
        aria-label={en ? 'Potato level' : '土豆阶位'} aria-valuetext={ranks[level]}
        onChange={event => {setPlaying(false);setLevel(Number(event.target.value));}}/>
      <button className="spud-btn" type="button" onClick={() => {
        if (reduced) {setLevel((level + 1) % ranks.length);return;}
        if (level === ranks.length - 1) setLevel(0);
        setPlaying(!playing);
      }}>{reduced ? en ? 'Next level' : '看下一阶' : playing ? en ? 'Pause' : '暂停一下' : en ? 'Watch it grow' : '看它长大'} <span aria-hidden="true">↑</span></button>
    </div>
    <Art scene="grow" pose={level}>
      <span className="spud-grow-stars" data-bloom={level > 3} aria-hidden="true">✦</span>
      <span className="spud-grow-token" aria-hidden="true">{level + 1}</span>
    </Art>
  </div>;
}
