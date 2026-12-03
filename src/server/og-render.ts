// This API can receive only a collection type, language and canonical first-party URL.
import sharp from 'sharp';
import {armillary, palette, PrintPlate, wrap} from './museum-print';

type Locale = 'zh'|'en';
type Category = 'home'|'single'|'duo'|'shrine';

const titles = {
  zh:{home:'馆藏星图',single:'单人物证',duo:'双人接话',shrine:'土豆神坛'},
  en:{home:'The Potato Atlas',single:'Single work',duo:'Duo exchange',shrine:'Potato shrine'},
};

const rendered=new Map<string,Promise<Buffer>>();
const maxCachedImages=32;

export function renderOg(locale:Locale,kind:Category,sourceUrl:string) {
  const key=JSON.stringify([locale,kind,sourceUrl]);
  const cached=rendered.get(key);
  if(cached) return cached;
  const image=drawOg(locale,kind,sourceUrl);
  rendered.set(key,image);
  if(rendered.size>maxCachedImages) rendered.delete(rendered.keys().next().value!);
  void image.catch(()=>{if(rendered.get(key)===image) rendered.delete(key);});
  return image;
}

async function drawOg(locale:Locale,kind:Category,sourceUrl:string) {
  const plate = new PrintPlate(1200,630);
  const {paper,print,ink,brass} = palette;
  plate.art('<rect width="1200" height="630" fill="'+paper+'"/><rect x="29" y="26" width="1142" height="578" fill="none" stroke="'+brass+'"/><path d="M55 105H1145M55 478H1145" stroke="'+brass+'"/>');
  plate.text('土豆物证档案馆',64,78,34,'title');
  plate.text('POTATO EVIDENCE MUSEUM',352,76,21);
  plate.art('<rect x="615" y="131" width="505" height="311" transform="rotate(1 867 286)" fill="'+print+'" stroke="'+brass+'"/>');
  plate.art(armillary(620,130,496,304));
  plate.text(locale==='en'?'MUSEUM COLLECTION':'馆藏目录',70,205,24,'body',ink);
  plate.text(titles[locale][kind],66,305,locale==='en'?59:76,'title');
  plate.text(locale==='en'?'View the collection at its source':'在档案馆查看当前展件',70,386,27);
  plate.qr(sourceUrl,1030,483,113,1);
  const fullLink = wrap(sourceUrl,940,23);
  // Very long hostnames remain encoded in full in the QR and canonical metadata.
  const lines = fullLink.length<=2 ? fullLink : wrap(new URL(sourceUrl).pathname,940,23);
  plate.text(locale==='en'?'COLLECTION LINK':'馆藏来源',68,521,21);
  lines.forEach((line,i)=>plate.text(line,68,555+i*30,23));
  const png = await plate.png();
  if (png.length<=500_000) return png;
  const indexed = await sharp(png).png({palette:true,colours:128,dither:0,compressionLevel:9}).toBuffer();
  if (indexed.length>500_000) throw new Error('OG exceeds 500000 bytes');
  return indexed;
}
