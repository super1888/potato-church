import type {Locale} from '../community/write';

export const modes=['response','translation','recipe','fact'] as const;
export type Mode=typeof modes[number];
export const titles={
  zh:{response:'日常回应',translation:'黑话翻译',recipe:'条件卜菜',fact:'有源科普'},
  en:{response:'Daily response',translation:'Kitchen translation',recipe:'Recipe by conditions',fact:'Sourced science'},
} satisfies Record<Locale,Record<Mode,string>>;
export const fieldLabels={
  zh:{ingredients:'食材',equipment:'设备',minutes:'可用时间（分钟）',servings:'人数'},
  en:{ingredients:'Ingredients',equipment:'Equipment',minutes:'Time available (minutes)',servings:'Servings'},
};
export const languageName=(value:Locale,locale:Locale)=>value==='zh'?(locale==='zh'?'中文':'Chinese'):(locale==='zh'?'英文':'English');
