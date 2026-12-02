import {armillary, MissingPrintGlyph, palette, PrintPlate, wrap} from './museum-print';

type Locale = 'zh'|'en';
export type TicketBlock = {
  versionId:string; label:string; text:string; credit:string; stampCode:string; isAi:boolean; kind?:'title'|'step';
};
export type TicketInput = {
  locale:Locale; kind:'single'|'duo'|'shrine'; sourceUrl:string; excerpt:boolean; blocks:TicketBlock[];
};
const stamps:Record<string,Record<Locale,string>> = {
  fiction:{zh:'虚构歪理/判词',en:'Fiction / verdict'},
  personal_recipe:{zh:'个人实做/我家做法',en:'Personal recipe / family method'},
  sourced_fact:{zh:'风物与科普（附权威出处）',en:'Sourced fact (with authority)'},
  ai_recipe:{zh:'AI 条件荐菜（待实做）',en:'AI recipe suggestion (untested)'},
  shop_poi:{zh:'店铺坐标（标明供应已核/待核）',en:'Shop location (supply status marked)'},
};
const titles = {
  zh:{single:'单人物证',duo:'双人接话',shrine:'土豆神坛'},
  en:{single:'Single work',duo:'Duo exchange',shrine:'Potato shrine'},
};
const MAX_PAGES = 4;
const bodyTop = 265, footerBottom = 1500, bodyWidth = 978;
const localAi = 'AI 生成 / AI-generated';
const setAi = '本组含 AI 生成内容 / Set includes AI-generated content';
const excerptMark = '节选 / Excerpt';

export class ExportEnvelopeError extends Error {
  readonly status = 422;
  readonly code = 'EXPORT_ENVELOPE';
  constructor(readonly details:{reason:'PAGE_LIMIT'|'BLOCK_TOO_TALL'|'MISSING_GLYPH';block:number;label:string;maxPages:4}) {
    super('EXPORT_ENVELOPE');
  }
}
function envelope(reason:ExportEnvelopeError['details']['reason'],block:number,label:string) {
  return new ExportEnvelopeError({reason,block,label,maxPages:MAX_PAGES});
}
function stampFor(block:TicketBlock,locale:Locale) {
  if (!Object.hasOwn(stamps,block.stampCode)) throw new Error('Unknown content stamp');
  return stamps[block.stampCode][locale];
}

type Piece = {block:TicketBlock; label:string; text:string; meta:string[]; body:string[]; height:number};
type Page = {parts:Piece[]; footer:string[]; footerTop:number};
function piece(block:TicketBlock,index:number,input:TicketInput,text=block.text,continued=false):Piece {
  const label = block.label + (continued ? (input.locale==='zh'?'（续）':' (cont.)') : '');
  try {
    const meta = wrap([...(block.isAi?[localAi]:[]),label,block.credit,stampFor(block,input.locale)].join('  ·  '),bodyWidth,27);
    const body = wrap(text,bodyWidth,38);
    return {block,label,text,meta,body,height:meta.length*39+body.length*57+42};
  } catch (err) {
    if (err instanceof MissingPrintGlyph) throw envelope('MISSING_GLYPH',index+1,label);
    throw err;
  }
}
function pageOf(parts:Piece[],input:TicketInput,hasAi:boolean):Page {
  const authorLabel = input.locale==='zh'?'本页署名  ':'Credits  ';
  const credits = [...new Set(parts.map(p=>p.block.credit))].join('  /  ');
  const identities = [...new Set(parts.map(p=>stampFor(p.block,input.locale)))].join('  ·  ');
  const footer = [...wrap(authorLabel+credits,703,26),...wrap(identities,703,25)];
  if (hasAi) footer.push(...wrap(setAi,703,25));
  return {parts,footer,footerTop:footerBottom-Math.max(240,footer.length*38+74)};
}
function fits(page:Page) {
  return bodyTop+page.parts.reduce((sum,p)=>sum+p.height,0) <= page.footerTop-24;
}

// Pack whole semantic blocks first. Only a step too large for an empty page
// may continue at an original sentence boundary, with its byline/identity repeated.
export function paginateTickets(input:TicketInput):Page[] {
  const hasAi = input.blocks.some(b=>b.isAi);
  const pages:Page[] = [];
  let current:Piece[] = [];
  function finish() {
    if (current.length) pages.push(pageOf(current,input,hasAi));
    current=[];
  }
  function place(part:Piece,index:number) {
    if (pages.length===MAX_PAGES) throw envelope('PAGE_LIMIT',index+1,part.label);
    current.push(part);
  }
  const sentences = new Intl.Segmenter(input.locale,{granularity:'sentence'});
  input.blocks.forEach((block,index) => {
    const whole = piece(block,index,input);
    if (fits(pageOf([...current,whole],input,hasAi))) {place(whole,index);return;}
    if (fits(pageOf([whole],input,hasAi))) {finish();place(whole,index);return;}
    if (block.kind!=='step') throw envelope('BLOCK_TOO_TALL',index+1,whole.label);

    let fragment = '';
    let continued = false;
    for (const {segment} of sentences.segment(block.text)) {
      let candidate = piece(block,index,input,fragment+segment,continued);
      if (!fits(pageOf([...current,candidate],input,hasAi))) {
        if (fragment) {place(piece(block,index,input,fragment,continued),index);continued=true;}
        finish();
        fragment='';
        candidate=piece(block,index,input,segment,continued);
        if (!fits(pageOf([candidate],input,hasAi))) throw envelope('BLOCK_TOO_TALL',index+1,candidate.label);
        if (pages.length===MAX_PAGES) throw envelope('PAGE_LIMIT',index+1,candidate.label);
      }
      fragment+=segment;
    }
    if (fragment) place(piece(block,index,input,fragment,continued),index);
  });
  finish();
  if (!pages.length) throw new Error('No selected ticket blocks');
  return pages;
}

export function coverTitle(block:TicketBlock,excerpt:boolean) {
  // Headings come from the first authorized block. A longer heading stays in
  // full in the body, where it has the same space as any other complete block.
  if (block.kind!=='title') return [];
  const lines=wrap(block.text,excerpt?750:978,43,'title');
  return lines.length<=2 ? lines : [];
}

export async function renderTickets(input:TicketInput) {
  const pages = paginateTickets(input);
  const output:{png:Buffer;range:string;versionIds:string[]}[] = [];
  for (const [i,page] of pages.entries()) {
    const {paper,print,ink,brass,olive} = palette;
    const en = input.locale==='en';
    const plate = new PrintPlate(1200,1600);
    // Rotate only the paper shell. Every subsequent element uses the unrotated canvas.
    plate.art('<rect width="1200" height="1600" fill="'+paper+'"/><rect x="49" y="47" width="1102" height="1485" fill="'+print+'" stroke="'+brass+'" stroke-width="2" transform="rotate(-0.6 600 800)"/>');
    plate.text('土豆物证档案馆',105,111,32,'title');
    plate.text('POTATO EVIDENCE MUSEUM',352,110,22);
    plate.text((en?'PLATE  ':'第 ')+(i+1)+'/'+pages.length+(en?'':' 张'),953,111,28);
    plate.art('<path d="M104 141H1096" stroke="'+brass+'" stroke-width="2"/>');
    const title = i===0 ? titles[input.locale][input.kind] :
      (en?(page.parts.some(p=>p.block.kind==='step')?'Recipe continued':'Exchange continued'):
        (page.parts.some(p=>p.block.kind==='step')?'步骤续卡':'接话续卡'));
    const heading=i===0 ? coverTitle(page.parts[0].block,input.excerpt) : [];
    if (heading.length) {
      heading.forEach((line,index)=>plate.text(line,100,(heading.length===1?222:202)+index*45,43,'title'));
    } else plate.text(title,100,222,61,'title');
    if (input.excerpt) plate.text(excerptMark,882,212,27);
    let y=bodyTop;
    for (const p of page.parts) {
      if (p.block.isAi) plate.art('<rect x="103" y="'+y+'" width="994" height="'+(p.meta.length*39-4)+'" fill="'+paper+'"/>');
      plate.art('<path d="M104 '+(y+2)+'v27" stroke="'+(p.block.isAi?olive:brass)+'" stroke-width="5"/>');
      for (const line of p.meta) {plate.text(line,119,y+28,27);y+=39;}
      for (const line of p.body) {plate.text(line,104,y+41,38);y+=57;}
      y+=42;
    }
    const gap=page.footerTop-y;
    if (gap>=225) {
      const h=Math.min(gap-44,435);
      plate.art(armillary(190,y+(gap-h)/2,820,h));
    }
    const fy=page.footerTop;
    const teeth='l-12 9 -12 -9 '.repeat(46);
    plate.art('<path d="M48 '+fy+'H1152V1517 '+teeth+' Z" fill="'+paper+'"/><path d="M1152 1517 '+teeth+'" fill="none" stroke="'+brass+'"/>');
    plate.art('<path d="M72 '+fy+'H1128" stroke="'+brass+'" stroke-width="2" stroke-dasharray="9 8"/>');
    plate.text(en?'SOURCE RECORD':'馆藏票根',103,fy+48,28,'title');
    page.footer.forEach((line,j)=>plate.text(line,104,fy+97+j*38,25,'body',ink));
    plate.qr(input.sourceUrl,870,fy+19,208);
    const labels=page.parts.map(p=>p.label);
    output.push({png:await plate.png(),range:labels.join(' · '),
      versionIds:[...new Set(page.parts.map(p=>p.block.versionId))]});
  }
  return output;
}
