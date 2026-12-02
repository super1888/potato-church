import type {TicketBlock,TicketInput} from '../../src/server/ticket-render';

export const sourceUrl = 'https://museum.example/zh/works/20d8faf0-1bca-47d9-a946-638a5fcf6109';
const base:TicketInput = {locale:'zh',kind:'single',sourceUrl,excerpt:false,blocks:[]};
const original:TicketBlock = {
  versionId:'original',label:'原句',text:'饺子有褶，薯泥也能捏褶。',credit:'阿芋',stampCode:'fiction',isAi:false,
};
export const short:TicketInput = {...base,blocks:[{...original,kind:'title'}]};
export const duo:TicketInput = {...base,kind:'duo',blocks:[original,
  {...original,versionId:'reply',label:'接话',text:'在我们家，洋芋和饺子都能下锅煮。',credit:'Lin · 灶边小记'},
  {...original,versionId:'inscription',label:'题跋',text:'案上这道褶，把两家厨房接在了一起。',credit:'土豆神',isAi:true},
]};

const credit='陈清禾 Chen Qinghe · Chengdu Kitchen Record';
const recipeBlock = {credit,stampCode:'personal_recipe',isAi:false};
const directions = [
  '把土豆刷净，削皮后切成三厘米见方的块，放入清水。', '把洋葱切薄片，再把胡萝卜切成细丁，分别装碗。',
  '拍松蒜瓣，切成细末，姜切成片，欧芹留下嫩叶。', '将土豆放入砂锅，倒入清水，盖上锅盖煮至微软。',
  '挑出一块，用叉子从中心压下，确认薯块可以压碎。', '舀出一小碗原汤，把其余水滤去，再把土豆送回锅中。',
  '趁热压成薯泥，保留少量颗粒，让成品有不同的口感。', '另起平底锅，加入橄榄油，小火慢慢炒软洋葱和胡萝卜。',
  '在锅中拨出空位，加入蒜末和姜片，炒出香气后挑出姜片。', '把炒过的配料折进薯泥，加入黑胡椒和盐，试尝咸淡。',
  '沿碗边把薯泥轻轻拌匀，再把留出的汤汁分两次加回。', '用浅盘装好，撒上欧芹和香菜，沿盘边淋米醋后趁热上桌。',
  '将剩余的薯泥装进带盖的小碗，待蒸汽散去后冷藏留用。',
];
const kitchen = {versionId:'recipe-head',label:'菜名、用量与出处',...recipeBlock,text:
  '成都家里的双锅薯泥 / Chengdu two-pan potato mash\n土豆 600 g，水 500 mL，洋葱 120 g，胡萝卜 80 g，蒜 2 瓣，姜 3 g，欧芹 5 g，橄榄油 15 mL，盐 4 g，黑胡椒 1 g，米醋 5 mL，香菜 3 g。\n出处：陈家灶边手记，第二册。'};
const translations=[
  'Scrub and peel the potatoes, cut into three-centimetre cubes, then submerge in clean water.',
  'Thinly slice the onion and dice the carrot. Put them into separate bowls beside the stove.',
  'Chop the garlic finely.', 'Cover and simmer gently.', 'Test with a fork.', 'Save a cup of the liquid.',
  'Mash while still warm.', 'Soften the vegetables.', 'Remove the ginger slices.', 'Fold in the vegetables.',
  'Add the liquid twice.', 'Finish with rice vinegar.', 'Chill the leftovers.',
];
const steps:TicketBlock[] = directions.map((direction,i)=>({
  versionId:'step-'+(i+1),label:'步骤 '+(i+1)+' / Step '+(i+1),kind:'step',...recipeBlock,
  text:direction+' '+translations[i],
}));
export function recipe(stepCount:number):TicketInput {
  return {...base,blocks:[kitchen,...steps.slice(0,stepCount)]};
}
