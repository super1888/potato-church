import {notFound} from 'next/navigation';
import {currentAccount} from '@/src/server/auth';
import {pool,validId} from '@/src/server/db';
import {kitchenSource,listKitchenRecipes,readClaim} from '@/src/server/kitchen-read';
import {getWork} from '@/src/server/works';
import {SiteFooter,SiteHeader} from '@/src/components/atlas/SiteChrome';
import {Offline} from '@/src/components/Offline';
import {RecipeForm} from '@/src/components/kitchen/RecipeForm';
import styles from '@/src/components/record.module.css';
import kitchen from '@/src/components/kitchen/kitchen.module.css';

export const dynamic='force-dynamic';
type Query={source?:string;version?:string;claim?:string;edit?:string};

export default async function KitchenPage({params,searchParams}:{params:Promise<{locale:'zh'|'en'}>;searchParams:Promise<Query>}) {
  const [{locale},{source,version,claim,edit}]=await Promise.all([params,searchParams]);
  if((source||version)&&(!source||!version||!validId(source)||!validId(version))||claim&&!validId(claim)||edit&&!validId(edit)||
    [source,claim,edit].filter(Boolean).length>1) notFound();
  const en=locale==='en';
  const query=source?'?source='+source+'&version='+version:claim?'?claim='+claim:edit?'?edit='+edit:'';
  const path='/kitchen'+query;
  let actor,recipes,origin,cooking,editing;
  try {
    actor=(await currentAccount())?.id??null;
    [recipes,origin,cooking,editing]=await Promise.all([listKitchenRecipes(),source&&version?kitchenSource(pool(),source,version):null,
      actor&&claim?readClaim(actor,claim):null,actor&&edit?getWork(edit):null]);
  } catch {return <Offline locale={locale} retryPath={'/'+locale+path}/>;}
  if(source&&!origin||actor&&claim&&!cooking||actor&&edit&&(!editing?.recipe||editing.ownerId!==actor)) notFound();
  return <><SiteHeader locale={locale} path={path}/><main className={styles.shell} id="main-content"><article className={styles.paper}>
    <h1>{en?'The Kitchen':'厨房真菜物证'}</h1>
    {!query&&recipes.length>0&&<section><h2>{en?'Recipes from the collection':'可复做菜谱'}</h2>
      <ul className={kitchen.recipes}>{recipes.map(recipe=><li key={recipe.versionId}>
        <a href={'/'+locale+'/works/'+recipe.workId}>{recipe.title}</a> · {recipe.credit} · {recipe.servings}{en?' servings':' 人份'} · {recipe.minutes}{en?' min':' 分钟'}
      </li>)}</ul>
    </section>}
    {cooking?.state==='withdrawn'&&<p>{en?'Interest challenge withdrawn':'意愿题已撤回'}</p>}
    {cooking?.fulfilledWorkId?<p><a href={'/'+locale+'/works/'+cooking.fulfilledWorkId}>{en?'Read your submitted dish':'查看已交回的实做'}</a></p>:
      cooking?.state==='withdrawn'?null:cooking?.source.closed?<p>{en?'The author has closed responses.':'来源作者已关闭接话。'}</p>:
      actor?<RecipeForm locale={locale} actor={actor} source={cooking?.source??origin??undefined} editing={editing??undefined}
        claim={cooking?{id:cooking.id,dish:cooking.dish}:undefined}/>:
        <p><a href={'/'+locale+'/login?returnTo='+encodeURIComponent('/'+locale+path)}>{en?'Sign in to record a dish':'登录后登记实做'}</a></p>}
  </article></main><SiteFooter locale={locale}/></>;
}
