import type {KitchenSource,KitchenWish,readRecipeOrigin,readRecipeWish,readReproductions} from '@/src/server/kitchen-read';
import type {Locale} from '../community/write';
import css from '../community/paper.module.css';
import {WishControls} from './WishControls';

export function KitchenLinks({locale,actor,reproductions,origin,wish,topics}:{locale:Locale;actor:string|null;
  reproductions:Awaited<ReturnType<typeof readReproductions>>;origin:Awaited<ReturnType<typeof readRecipeOrigin>>;
  wish:Awaited<ReturnType<typeof readRecipeWish>>;topics:{source:KitchenSource;wishes:KitchenWish[]}[]}) {
  const en=locale==='en',root='/'+locale;
  const description=(kind:'reproduction'|'adaptation')=>kind==='reproduction'?(en?'Reproduction':'复现原梗'):(en?'Adaptation':'借梗改做');
  return <>
    {(origin||wish)&&<section className={css.section}><h2>{en?'Recipe source':'实做来源'}</h2>
      {origin?.state==='withdrawn'&&<p>{en?'Source withdrawn':'来源已撤回'}</p>}
      {origin?.state==='available'&&<>
        <p>{description(origin.kind)} · <a href={root+'/works/'+origin.source.workId+'?version='+origin.source.versionId}>
          {origin.source.title}</a> · {origin.source.credit}
          {origin.source.isAi&&' · '+(en?'AI recipe suggestion (untested)':'AI 条件荐菜（待实做）')}</p>
        <p>{origin.detail}</p>
        {origin.source.revised&&<a href={root+'/works/'+origin.source.workId}>{en?'Source revised · read current version':'来源已更正 · 阅读当前版本'}</a>}
      </>}
      {wish&&<p><a href={root+'/works/'+wish.workId+'?version='+wish.versionId+'#wish-'+wish.id}>
        {en?'Back to the interest challenge':'回到意愿题'} · {wish.dish}</a></p>}
    </section>}
    {reproductions.length>0&&<section className={css.section}><h2>{en?'Dishes readers made':'一梗多证'}</h2>
      <ul className={css.referenceList}>{reproductions.map(recipe=><li key={recipe.versionId}>
        <p><a href={root+'/works/'+recipe.workId}>{recipe.title}</a> · {recipe.credit} · {description(recipe.kind)}</p>
        {recipe.detail&&<p>{recipe.detail}</p>}
        {recipe.sourceWithdrawn&&<p>{en?'Source withdrawn':'所接来源已撤回'}</p>}
        {recipe.sourceRevised&&<p>{en?'Source revised':'所接来源已有新版'}</p>}
      </li>)}</ul>
    </section>}
    {topics.map(({source,wishes})=><div key={source.versionId}>
      {!source.closed&&<p><a href={root+'/kitchen?source='+source.workId+'&version='+source.versionId}>
        {en?'Record your version of this dish':'登记这个题目的实做'}</a></p>}
      <WishControls locale={locale} actor={actor} source={source} wishes={wishes}/>
    </div>)}
  </>;
}
