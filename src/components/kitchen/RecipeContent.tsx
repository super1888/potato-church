import type {PersonalRecipe} from '@/src/server/recipe';
import type {Locale} from '../community/write';
import styles from './kitchen.module.css';

export function RecipeContent({recipe,locale,language}:{recipe:PersonalRecipe;locale:Locale;language:Locale}) {
  const en=locale==='en';
  return <section className={styles.method} lang={language}>
    <p>{en?'Servings':'份量'} · {recipe.servings}　{en?'Minutes':'分钟'} · {recipe.minutes}</p>
    <h2>{en?'Ingredients and amounts':'原料与用量'}</h2><ul>{recipe.ingredients.map((item,i)=><li key={i}>{item}</li>)}</ul>
    <h2>{en?'Steps':'步骤'}</h2><ol>{recipe.steps.map((step,i)=><li key={i}>{step}</li>)}</ol>
    {recipe.result&&<><h2>{en?'Finished dish notes':'成品记录'}</h2><p>{recipe.result}</p></>}
  </section>;
}
