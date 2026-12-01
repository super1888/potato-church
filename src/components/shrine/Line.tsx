import type {ReactNode} from 'react';
import type {ShrinePart} from '@/src/server/shrine';
import type {Locale} from '../community/write';
import {fieldLabels,languageName,titles} from './labels';
import css from '../community/paper.module.css';
import styles from './shrine.module.css';

export function Line({part,locale,originalId,children}:{part:ShrinePart;locale:Locale;originalId?:string;children?:ReactNode}) {
  const en=locale==='en';
  const recipe=part.recipe;
  const labels=fieldLabels[locale];
  const stamp=part.stampCode==='sourced_fact'?(en?'Sourced fact':'有源科普'):
    part.stampCode==='ai_recipe'?(en?'AI recipe (not yet kitchen-tested)':'AI 条件荐菜（待实做）'):
    (en?'Fictional role / playful verdict':'角色虚构 / 趣味判词');
  return <section id={'line-'+part.versionId} className={[css.card,css.duoSheet,styles.answer].join(' ')}>
    <div className={css.row}>{part.isAi&&<strong className={css.aiStamp}>{en?'AI-generated':'AI 生成'}</strong>}
      {part.isAi&&<span className={styles.label}>{stamp}</span>}</div>
    <h2>{part.isAi?(recipe?<span lang={part.locale}>{recipe.name}</span>:
      part.mode==='fact'?(en?'What the sources say':'有据可查的回答'):titles[locale][part.mode]):(en?'Original question':'提问原文')}</h2>
    {part.isAi&&part.mode==='translation'&&<p>{en?'Original language':'原语'} · {languageName(part.locale==='zh'?'en':'zh',locale)}
      {'　'}{en?'Translation':'译文'} · {languageName(part.locale,locale)}
      {originalId&&<> · <a href={'#line-'+originalId}>{en?'Read original':'查看原语'}</a></>}</p>}
    {!part.isAi&&<p>{en?'Original language':'原语'} · {languageName(part.locale,locale)}</p>}
    {recipe?<><p>{en?'Servings':'份量'} · {recipe.servings}　{en?'Estimated time':'预计耗时'} · {recipe.minutes} {en?'min':'分钟'}</p>
      <h3>{en?'Ingredients and amounts':'原料与用量'}</h3><ul lang={part.locale}>{recipe.ingredients.map((item,i)=><li key={i}>{item}</li>)}</ul>
      <h3>{en?'Steps':'步骤'}</h3><ol lang={part.locale}>{recipe.steps.map((step,i)=><li key={i}>{step}</li>)}</ol></>:
      part.claims?.length?<ul>{part.claims.map(claim=><li key={claim.sourceId}><span lang={part.locale}>{claim.text}</span>
        <span className={styles.sources}><a href={claim.url} hrefLang={claim.locale} lang={claim.locale}>{claim.title}</a></span></li>)}</ul>:
      part.text?<blockquote lang={part.locale}>{part.text}</blockquote>:<p>{en?'Source withdrawn':'来源已撤回'}</p>}
    {!part.isAi&&part.mode==='recipe'&&part.conditions&&<dl>{(['ingredients','equipment','minutes','servings'] as const).map(key=>
      <div key={key}><dt>{labels[key]}</dt><dd lang={part.locale}>{part.conditions?.[key]??'—'}</dd></div>)}</dl>}
    <p className={styles.byline}>{part.isAi?(en?'Official AI role':'官方 AI 角色'):(en?'Recorded by':'记录人')} · <span lang={part.isAi?'zh':part.locale}>{part.credit}</span></p>
    {children}
  </section>;
}
