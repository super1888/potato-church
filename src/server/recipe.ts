import type {ShrineRecipe} from './shrine';
import {isObject} from './works';

function list(value:unknown):value is string[] {
  return Array.isArray(value)&&value.length>0&&value.every(item=>typeof item==='string'&&item.trim());
}
export function isTicketRecipe(value:unknown):value is ShrineRecipe {
  return isObject(value)&&typeof value.name==='string'&&!!value.name.trim()&&list(value.ingredients)&&list(value.steps)
    &&Number.isSafeInteger(value.minutes)&&Number(value.minutes)>0&&Number.isSafeInteger(value.servings)&&Number(value.servings)>0;
}
