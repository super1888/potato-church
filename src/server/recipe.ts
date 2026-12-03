import type {ShrineRecipe} from './shrine';
import {isObject,WorkError,type Locale} from './works';
import {isOfficialByline} from './official-ai';

export type IngredientAmount={name:string;amount:string};
export type PersonalRecipe=ShrineRecipe & {ingredientAmounts?:IngredientAmount[];result?:string};

function list(value:unknown):value is string[] {
  return Array.isArray(value)&&value.length>0&&value.every(item=>typeof item==='string'&&item.trim());
}
export function isTicketRecipe(value:unknown):value is ShrineRecipe {
  return isObject(value)&&typeof value.name==='string'&&!!value.name.trim()&&list(value.ingredients)&&list(value.steps)
    &&Number.isSafeInteger(value.minutes)&&Number(value.minutes)>0&&Number.isSafeInteger(value.servings)&&Number(value.servings)>0;
}

export function personalRecipe(value:unknown):PersonalRecipe|null {
  if(!isTicketRecipe(value)) return null;
  const {name,ingredients,minutes,servings,steps}=value;
  const source=value as PersonalRecipe;
  return {name,ingredients,minutes,servings,steps,
    ...(source.ingredientAmounts?{ingredientAmounts:source.ingredientAmounts}:{}),
    ...(typeof source.result==='string'?{result:source.result}:{})};
}

export function parsePersonalRecipe(body:Record<string,unknown>) {
  const {recipe,locale,credit}=body;
  if(body.displayConsent!==true) throw new WorkError(422,'DISPLAY_CONSENT_REQUIRED');
  if(locale!=='zh'&&locale!=='en') throw new WorkError(422,'INVALID_LOCALE');
  if(!text(credit,120)) throw new WorkError(422,'INVALID_CREDIT');
  if(isOfficialByline(credit.trim())) throw new WorkError(422,'RESERVED_BYLINE');
  if(!isObject(recipe)||Object.keys(recipe).some(key=>!['name','ingredients','minutes','servings','steps','result'].includes(key)))
    throw new WorkError(422,'INVALID_RECIPE_STRUCTURE');
  const {name,minutes,servings,ingredients,steps,result}=recipe;
  if(!text(name,300)) throw new WorkError(422,'RECIPE_NAME_REQUIRED');
  if(!wholeNumber(servings)||!wholeNumber(minutes)) throw new WorkError(422,'RECIPE_SERVINGS_AND_TIME_REQUIRED');
  if(!Array.isArray(ingredients)||!ingredients.length||ingredients.length>50) throw new WorkError(422,'RECIPE_INGREDIENT_REQUIRED');
  const ingredientAmounts=Array.from(ingredients,(item,index):IngredientAmount=>{
    if(!isObject(item)||Object.keys(item).some(key=>key!=='name'&&key!=='amount')||!text(item.name,160))
      throw new WorkError(422,'RECIPE_INGREDIENT_REQUIRED',{item:index+1});
    if(!text(item.amount,160)) throw new WorkError(422,'RECIPE_AMOUNT_REQUIRED',{item:index+1});
    return {name:item.name,amount:item.amount};
  });
  if(!Array.isArray(steps)||!steps.length||steps.length>50) throw new WorkError(422,'RECIPE_STEP_REQUIRED');
  const directions=Array.from(steps,(step,index)=>{
    if(!text(step,4000)) throw new WorkError(422,'RECIPE_STEP_REQUIRED',{item:index+1});
    return step;
  });
  if(!text(result,2000)) throw new WorkError(422,'RECIPE_RESULT_REQUIRED');
  const content:PersonalRecipe={name,minutes,servings,result,ingredientAmounts,steps:directions,
    ingredients:ingredientAmounts.map(({name,amount})=>name+' · '+amount)};
  return {locale:locale as Locale,credit,recipe:content};
}

function text(value:unknown,max:number):value is string {
  return typeof value==='string'&&value.length<=max&&!!value.trim()&&!value.includes('\0');
}
function wholeNumber(value:unknown):value is number {
  return typeof value==='number'&&Number.isInteger(value)&&value>0&&value<=2_147_483_647;
}
