export type CastId = 'god' | 'fry' | 'mash' | 'pip' | 'yam' | 'chip' | 'old';
export type Expression = 'rest' | 'happy' | 'surprised' | 'smug' | 'nervous';

type Localized = {zh:string; en:string};
type Role = {
  name:Localized;
  line:Localized;
  idle:Localized;
  palette:readonly [base:string, shade:string, accent:string];
  viewBox:string;
  reaction:Exclude<Expression,'rest'>;
};

export const outline = '#352131';
export const cast:Record<CastId,Role> = {
  god: {
    name:{zh:'土豆之神',en:'Potato God'},
    line:{zh:'据本神推算，宇宙两面都要煎。',en:'By my calculations, the universe must be fried on both sides.'},
    idle:{zh:'芽冠被风压低再弹起，须尖慢半拍。',en:'His crown bends in the breeze, then the tips of his beard catch up.'},
    palette:['#f6bd6d','#cc8150','#a4c76a'],viewBox:'-2 0 204 194',reaction:'smug',
  },
  fry: {
    name:{zh:'薯条仔',en:'Fry'},
    line:{zh:'快点快点！我凉了就不脆啦！',en:'Hurry up! I’m losing my crunch!'},
    idle:{zh:'左右脚轮流踩地，另一只手催拍子。',en:'He taps one foot and then the other and conducts with his spare hand.'},
    palette:['#ffd369','#e99949','#db6054'],viewBox:'41 -1 118 200',reaction:'surprised',
  },
  mash: {
    name:{zh:'泥泥',en:'Mash'},
    line:{zh:'等我一下，我正在慢慢地摊。',en:'Give me a minute. I’m slowly spreading out.'},
    idle:{zh:'软边从左到右慢慢摊开，再收回一角。',en:'Her soft edge spreads from left to right, then curls back in.'},
    palette:['#fff1c5','#e6b184','#d7795f'],viewBox:'1 56 198 133',reaction:'happy',
  },
  pip: {
    name:{zh:'小不点',en:'Pip'},
    line:{zh:'为什么呀？然后呢？',en:'But why? And then what?'},
    idle:{zh:'一只脚蹭地，整颗身子凑过去听。',en:'One foot scuffs the floor as Pip leans in to listen.'},
    palette:['#ffbc74','#db865a','#a9cc85'],viewBox:'36 65 126 122',reaction:'surprised',
  },
  yam: {
    name:{zh:'红薯卧底',en:'Undercover Yam'},
    line:{zh:'谁说我甜？那是土豆味的糖。',en:'Who said I was sweet? It’s potato-flavored sugar.'},
    idle:{zh:'假胡子的一边松开，他赶紧用手压住。',en:'One end of his fake mustache slips and he presses it back.'},
    palette:['#b97191','#91465f','#ffd083'],viewBox:'23 3 153 195',reaction:'nervous',
  },
  chip: {
    name:{zh:'薯片姐',en:'Chip'},
    line:{zh:'你这歪理挺大，就是有点薄。',en:'That’s a big theory. A little thin, though.'},
    idle:{zh:'重心换到另一条腿，皱边像纸片抖一下。',en:'She shifts feet and flicks her ruffled edge like paper.'},
    palette:['#ffe077','#eab04f','#dc7855'],viewBox:'10 34 180 157',reaction:'smug',
  },
  old: {
    name:{zh:'老芽',en:'Old Sprout'},
    line:{zh:'《芽经》里写过。第几页？等我翻翻。',en:'It’s in the Book of Sprouts. Which page? Let me see.'},
    idle:{zh:'用一只手翻书页，眼镜随低头滑下一点。',en:'He turns a page as his glasses slide down his nose.'},
    palette:['#dcb184','#ab735a','#a0c47c'],viewBox:'12 1 177 187',reaction:'happy',
  },
};

export const modelOrder:CastId[] = ['god','fry','mash','pip','yam','chip','old'];
export const stageOrder:CastId[] = ['fry','mash','god','pip','yam','chip','old'];
export const expressions:Exclude<Expression,'rest'>[] = ['happy','surprised','smug','nervous'];
export const expressionNames:Record<Expression,Localized> = {
  rest:{zh:'正面',en:'Front'},
  happy:{zh:'开心',en:'Happy'},
  surprised:{zh:'惊讶',en:'Surprised'},
  smug:{zh:'得意',en:'Smug'},
  nervous:{zh:'心虚',en:'Nervous'},
};
