import test from 'node:test';
import assert from 'node:assert/strict';
import sharp from 'sharp';
import jsQR from 'jsqr';
import {renderOg} from '../src/server/og-render';
import {measure,wrap,wrapWithOffsets} from '../src/server/museum-print';
import {coverTitle,ExportEnvelopeError,paginateTickets,renderTickets,type TicketInput} from '../src/server/ticket-render';
import {short,duo,recipe,sourceUrl} from './fixtures/s5-plates';

async function inspectTicket(png:Buffer,source=sourceUrl) {
  const meta=await sharp(png).metadata();
  assert.equal(meta.width,1200); assert.equal(meta.height,1600); assert.equal(meta.format,'png');
  const chunks:string[]=[];
  for(let offset=8;offset<png.length;offset+=12+png.readUInt32BE(offset)) {
    chunks.push(png.toString('ascii',offset+4,offset+8));
  }
  assert.ok(chunks.every(c=>['IHDR','IDAT','IEND','pHYs','sRGB'].includes(c)),chunks.join(','));
  const {data,info}=await sharp(png).ensureAlpha().raw().toBuffer({resolveWithObject:true});
  assert.equal(jsQR(new Uint8ClampedArray(data),info.width,info.height,{inversionAttempts:'dontInvert'})?.data,source);
}

test('neutral Chinese and English collection plates stay within the actual crawler image envelope',async()=>{
  for(const locale of ['zh','en'] as const) for(const kind of ['home','single','duo','shrine'] as const) {
    const url = kind==='home'?'https://museum.example/'+locale:sourceUrl.replace('/zh/','/'+locale+'/');
    const rendering=renderOg(locale,kind,url);
    assert.equal(renderOg(locale,kind,url),rendering);
    const png=await rendering;
    const {width,height,format}=await sharp(png).metadata();
    assert.deepEqual([width,height,format],[1200,630,'png']); assert.ok(png.length<=500_000);
  }
});

test('a long canonical hostname remains eligible for a neutral OG plate',async()=>{
  const hostname=Array.from({length:4},()=> 'a'.repeat(61)).join('.');
  const img=await renderOg('en','single','https://'+hostname+'/en/works/20d8faf0-1bca-47d9-a946-638a5fcf6109');
  assert.ok(img.length<=500000);
});

test('minimum human ticket and typical duo with an inscription fit one plate and decode back to source',async()=>{
  const human=paginateTickets(short),mix=paginateTickets(duo);
  assert.equal(human.length,1); assert.equal(mix.length,1);
  assert.doesNotMatch(human[0].footer.join(),/AI/);
  assert.match(mix[0].footer.join(),/本组含 AI 生成内容/);
  assert.match(mix[0].parts[2].meta.join(),/AI 生成 \/ AI-generated/);
  assert.doesNotMatch(mix[0].parts[0].meta.join(),/AI/);
  for(const sample of [short,duo]) {
    const pages=await renderTickets(sample); assert.equal(pages.length,1); await inspectTicket(pages[0].png);
  }
  const englishUrl=sourceUrl.replace('/zh/','/en/');
  const english=await renderTickets({...short,locale:'en',sourceUrl:englishUrl});
  assert.equal(english.length,1);
  await inspectTicket(english[0].png,englishUrl);
});

test('one complete step past the boundary starts a second card; twelve measured steps fill four, thirteen overflow',async()=>{
  assert.equal(paginateTickets(recipe(1)).length,1);
  const two=await renderTickets(recipe(2));
  assert.equal(two.length,2); assert.equal(two[1].range,'步骤 2 / Step 2');
  for(const page of two) await inspectTicket(page.png);
  const four=recipe(12); assert.equal([...four.blocks[0].credit].length,40);
  const result=await renderTickets(four);
  assert.equal(result.length,4);
  assert.deepEqual(result.flatMap(p=>p.versionIds),four.blocks.map(b=>b.versionId));
  for(const p of result) await inspectTicket(p.png);
  const englishUrl=sourceUrl.replace('/zh/','/en/');
  const english=await renderTickets({...four,locale:'en',sourceUrl:englishUrl});
  assert.equal(english.length,4);
  for(const p of english) await inspectTicket(p.png,englishUrl);
  await assert.rejects(renderTickets(recipe(13)),e=>e instanceof ExportEnvelopeError && e.status===422 &&
    e.code==='EXPORT_ENVELOPE' && e.details.block===14 && e.details.label==='步骤 13 / Step 13');
  // A late AI contribution marks even the pages which contain only human text.
  const mixed=structuredClone(four);
  mixed.blocks.at(-1)!.isAi=true;
  const mixedPages=paginateTickets(mixed);
  assert.ok(mixedPages.length>1 && mixedPages[0].parts.every(p=>!p.block.isAi));
  assert.ok(mixedPages.every(p=>p.footer.join('').includes('Set includes AI-generated content')));
  const excerpt = {...four,excerpt:true,blocks:[four.blocks[0],four.blocks[4]]};
  const selected=await renderTickets(excerpt);
  const unmarked=await renderTickets({...excerpt,excerpt:false});
  assert.equal(selected.length,1);
  assert.deepEqual(selected[0].versionIds,['recipe-head','step-4']);
  assert.notDeepEqual(selected[0].png,unmarked[0].png);
  await inspectTicket(selected[0].png);
});

test('oversized steps use sentence boundaries where possible and still enforce the four-page limit',()=>{
  const sample = recipe(1);
  const sentence='先把锅边的土豆压匀，然后保留原有的纹理。';
  const text=sentence.repeat(40);
  const input={...sample,blocks:[short.blocks[0],{...sample.blocks[1],text,isAi:true,stampCode:'ai_recipe'}]};
  const pages=paginateTickets(input);
  assert.ok(pages.length>=2);
  const parts=pages.flatMap(p=>p.parts).filter(p=>p.block.kind==='step');
  assert.equal(parts.map(p=>p.text).join(''),text);
  assert.ok(parts.every(p=>p.text.endsWith('。') && p.meta.join('').includes('AI 生成') && p.meta.join('').includes('AI 条件荐菜（待实做）')));
  assert.ok(parts.slice(1).every(p=>p.label.endsWith('（续）')));
  assert.ok(pages.every(p=>p.footer.join('').includes('本组含 AI 生成内容')));
  assert.throws(()=>paginateTickets({...sample,blocks:[{...sample.blocks[1],text:'土'.repeat(2000)}]}),
    e=>e instanceof ExportEnvelopeError && e.details.reason==='PAGE_LIMIT');
});

test('a 400- or 800-character Chinese reply and a 1000-character English reply continue with exact text and a QR on every page',async()=>{
  const examples=[
    {locale:'zh',text:'土豆'.repeat(199)+'熟。',length:400,pages:2,oneSentence:true},
    {locale:'zh',text:'土豆片都需先洗干净。'.repeat(80),length:800,pages:3,oneSentence:false},
    {locale:'en',text:'We peel the potatoes for lunch. '.repeat(32).slice(0,1000),length:1000,pages:2,oneSentence:false},
  ] as const;
  for(const {locale,text,length,pages,oneSentence} of examples) {
    const block={...duo.blocks[1],label:locale==='zh'?'接话':'Reply',text};
    const input:TicketInput={...duo,locale,sourceUrl:sourceUrl.replace('/zh/','/'+locale+'/'),blocks:[block]};
    assert.equal(text.length,length);
    const layout=paginateTickets(input);
    assert.equal(layout.length,pages);
    const parts=layout.flatMap(p=>p.parts);
    assert.equal(parts.map(p=>p.text).join(''),text);
    assert.ok(parts.every(p=>p.meta.join('').includes(block.credit)&&p.block.stampCode===block.stampCode));
    assert.ok(parts.slice(1).every(p=>p.label.endsWith(locale==='zh'?'（续）':' (cont.)')));
    if(oneSentence) assert.equal(parts.flatMap(p=>p.body).join(''),text);
    else assert.ok(parts.slice(0,-1).every(p=>/[。.]\s*$/.test(p.text)));
    for(const page of await renderTickets(input)) await inspectTicket(page.png,input.sourceUrl);
  }
});

test('one long Chinese reply fits exactly four plates and the next character requires a fifth',async()=>{
  // Fifteen lines of twenty-five full-width characters on each plate.
  const text=('土'.repeat(24)+'。').repeat(60);
  const block={...short.blocks[0],kind:undefined,label:'接话',text};
  const input={...duo,blocks:[block]};
  const pages=paginateTickets(input);
  assert.deepEqual(pages.map(p=>p.parts[0].text.length),[375,375,375,375]);
  assert.equal(pages.flatMap(p=>p.parts.map(part=>part.text)).join(''),text);
  for(const page of await renderTickets(input)) await inspectTicket(page.png);
  await assert.rejects(renderTickets({...input,blocks:[{...block,text:text+'土'}]}),
    e=>e instanceof ExportEnvelopeError && e.status===422 && e.code==='EXPORT_ENVELOPE' && e.details.reason==='PAGE_LIMIT');
});

test('every continuation of a long shrine answer repeats the local AI mark, byline, stamp and group AI notice',async()=>{
  const text='把土豆刷净，削皮后下锅。'.repeat(68);
  const answer={...duo.blocks[2],label:'回答',text,stampCode:'ai_recipe'};
  const input:TicketInput={...short,kind:'shrine',blocks:[short.blocks[0],answer]};
  const layout=paginateTickets(input);
  assert.ok(layout.length>=3);
  assert.equal(layout.flatMap(p=>p.parts.filter(part=>part.block===answer)).map(part=>part.text).join(''),text);
  for(const [i,page] of layout.entries()) {
    const meta=page.parts.find(p=>p.block===answer)?.meta.join('');
    assert.match(meta??'',/AI 生成 \/ AI-generated.*土豆神.*AI 条件荐菜（待实做）/);
    if(i>0) assert.match(meta??'',/回答（续）/);
    assert.match(page.footer.join(''),/本组含 AI 生成内容/);
  }
  for(const page of await renderTickets(input)) await inspectTicket(page.png);
});

test('stamps, credits, mixed-script glyphs and very long words stay measurable and recoverable',()=>{
  const sample=structuredClone(short);
  const cases={fiction:'虚构歪理/判词',personal_recipe:'个人实做/我家做法',sourced_fact:'风物与科普（附权威出处）',
    ai_recipe:'AI 条件荐菜（待实做）',shop_poi:'店铺坐标（标明供应已核/待核）'};
  for(const [code,label] of Object.entries(cases)) {
    sample.blocks[0].stampCode=code;
    assert.ok(paginateTickets(sample)[0].footer.join('').includes(label));
  }
  const mixed='洋芋 🥔 · Crème fraîche '+ 'unbroken'.repeat(30);
  const lines=wrap(mixed,978,38);
  assert.equal(lines.join(''),mixed);
  assert.ok(lines.every(l=>measure(l,38)<=978));
  assert.notEqual(measure('iii',38),measure('WWW',38));
  const phrase='把土豆切片。再加水。';
  const wrapped=wrap(phrase,measure('把土豆切片',38),38);
  assert.equal(wrapped.join(''),phrase);
  assert.ok(wrapped.every(line=>!line.startsWith('。')));
  const whitespace='土豆\t切片。\r\n\n洋芋\r清水';
  const measured=wrapWithOffsets(whitespace,measure('把土豆切片',38),38);
  assert.equal(measured.at(-1)?.end,whitespace.length);
  assert.equal(measured.map(line=>line.text).join(''),whitespace.replaceAll('\t','    ').replace(/[\r\n]/g,''));
  // The display face contains only fixed legends. Other CJK uses the bundled body fallback.
  assert.ok(measure('蘸',38,'title')>0);
  const title={...sample.blocks[0],text:'川西双锅薯泥 / Chengdu two-pan potato mash'};
  const cover=coverTitle(title,true);
  assert.equal(cover.join(''),title.text);
  assert.ok(cover.length<=2&&cover.every(line=>measure(line,43,'title')<=750));
  const long={...title,text:title.text.repeat(4)};
  assert.deepEqual(coverTitle(long,true),[]);
  assert.equal(paginateTickets({...sample,blocks:[long]})[0].parts[0].body.join(''),long.text);
  assert.throws(()=>paginateTickets({...short,blocks:[{...short.blocks[0],text:'\u{10FFFF}'}]}),
    e=>e instanceof ExportEnvelopeError && e.details.reason==='MISSING_GLYPH');
});
