// Node print plates. The same shaped glyph runs supply both metrics and outlines.
import {readFileSync} from 'node:fs';
import {join} from 'node:path';
import {create, type Font} from 'fontkit';
import sharp from 'sharp';
import QRCode from 'qrcode';

type Face = 'body'|'title'|'symbols';
const faces: Partial<Record<Face,Font>> = {};
function font(face: Face): Font {
  if (!faces[face]) {
    // Literal asset paths allow Next's server file tracer to package the private fonts.
    const file = face === 'title' ? join(process.cwd(),'src/server/fonts/MuseumTitle.ttf') :
      face === 'symbols' ? join(process.cwd(),'src/server/fonts/MuseumSymbols.ttf') :
        join(process.cwd(),'src/server/fonts/MuseumText.otf');
    const parsed = create(readFileSync(file));
    if (!('layout' in parsed)) throw new Error('Invalid print face');
    faces[face] = parsed;
  }
  return faces[face];
}
const words = new Intl.Segmenter('zh', {granularity:'word'});
const characters = new Intl.Segmenter('zh', {granularity:'grapheme'});
const closingPunctuation = /^[、。，！？；：）》】」』]/u;
const ink = '#2C221B';
export const palette = {paper:'#F8F2E7', print:'#FFFDF7', ink, brass:'#9A7B4F', olive:'#5B7F3B'};

export class MissingPrintGlyph extends Error {}

function runs(value: string, face: Face) {
  const chunks: {face: Face; value: string}[] = [];
  for (const {segment} of characters.segment(value)) {
    // Variation selectors / joiners are interpreted in the shaping run.
    const points = Array.from(segment).filter(c => !/[\p{Variation_Selector}\u200d\u200c]/u.test(c));
    const available = (f: Face) => points.every(c => font(f).hasGlyphForCodePoint(c.codePointAt(0)!));
    let selected: Face;
    if ((segment.includes('\uFE0F') || /\p{Emoji_Presentation}/u.test(segment)) && available('symbols')) selected = 'symbols';
    else if (available(face)) selected = face;
    else if (face !== 'body' && available('body')) selected = 'body';
    else if (available('symbols')) selected = 'symbols';
    else throw new MissingPrintGlyph(segment);
    const last = chunks.at(-1);
    if (last?.face === selected) last.value += segment;
    else chunks.push({face:selected, value:segment});
  }
  return chunks.map(chunk => {
    const f = font(chunk.face);
    return {face:chunk.face, font:f, run:f.layout(chunk.value)};
  });
}

export function measure(value:string, size:number, face:Face='body') {
  return runs(value,face).reduce((sum,{font,run}) => sum + run.advanceWidth * size / font.unitsPerEm, 0);
}

// Keep word boundaries when possible; a long word/URL can wrap between graphemes.
// Preserve explicit line breaks, including empty lines.
export function wrap(text:string,width:number,size:number,face:Face='body'):string[] {
  return wrapWithOffsets(text,width,size,face).map(line=>line.text);
}

export function wrapWithOffsets(text:string,width:number,size:number,face:Face='body') {
  const lines:{text:string;end:number}[]=[];
  let end=0;
  const paragraphs=text.split(/(\r\n?|\n)/);
  const print=(value:string)=>value.replace(/\t/g,'    ');
  const measureLine=(value:string)=>measure(print(value),size,face);
  function push(line:string,separator='') {
    end+=line.length+separator.length;
    lines.push({text:print(line),end});
  }
  for(let i=0;i<paragraphs.length;i+=2) {
    let line = '';
    for (const {segment} of words.segment(paragraphs[i])) {
      if (measureLine(line+segment) <= width) { line += segment; continue; }
      if (line && closingPunctuation.test(segment)) {
        const previous=Array.from(characters.segment(line)).at(-1)!;
        if (previous.index && measureLine(previous.segment+segment)<=width) {
          push(line.slice(0,previous.index));
          line=previous.segment+segment;
          continue;
        }
      }
      if (line) {push(line); line='';}
      if (measureLine(segment) <= width) {line=segment; continue;}
      for (const {segment:grapheme} of characters.segment(segment)) {
        if (line && measureLine(line+grapheme)>width) {push(line); line='';}
        line += grapheme;
      }
    }
    push(line,paragraphs[i+1]);
  }
  return lines;
}

export class PrintPlate {
  private paths = new Map<string,string>();
  private elements: string[] = [];
  constructor(readonly width:number, readonly height:number) {}

  // This channel only receives repository artwork and geometry, never submitted text.
  art(svg:string) { this.elements.push(svg); }

  photo(jpeg:Buffer,x:number,y:number,width:number,height:number) {
    this.art(`<image x="${x}" y="${y}" width="${width}" height="${height}" preserveAspectRatio="xMidYMid meet"
      xlink:href="data:image/jpeg;base64,${jpeg.toString('base64')}"/>`);
  }

  text(value:string,x:number,baseline:number,size:number,face:Face='body',color=ink) {
    for (const {face:used,font,run} of runs(value,face)) {
      const scale = size / font.unitsPerEm;
      let cursor = 0;
      const uses = run.glyphs.map((g,i) => {
        const key = used+g.id;
        if (!this.paths.has(key)) this.paths.set(key,g.path.toSVG());
        const p = run.positions[i];
        const transform = 'translate('+(cursor+p.xOffset)+' '+p.yOffset+')';
        cursor += p.xAdvance;
        return '<use xlink:href="#'+key+'" transform="'+transform+'"/>';
      });
      this.art('<g fill="'+color+'" transform="translate('+x+' '+baseline+') scale('+scale+' '+(-scale)+')">'+uses.join('')+'</g>');
      x += run.advanceWidth * scale;
    }
  }

  qr(value:string,x:number,y:number,box:number,minUnit=2) {
    const {modules} = QRCode.create(value,{errorCorrectionLevel:'M'});
    const unit = Math.floor(box / (modules.size+8)); // four clear modules on every edge
    if (unit < minUnit) throw new Error('Source URL exceeds QR area');
    const inset = Math.floor((box - unit*modules.size)/2);
    const squares:string[]=[];
    for (let r=0;r<modules.size;r++) for (let c=0;c<modules.size;c++) {
      if (modules.get(r,c)) squares.push('M'+(x+inset+c*unit)+' '+(y+inset+r*unit)+'h'+unit+'v'+unit+'h-'+unit+'z');
    }
    this.art('<rect x="'+x+'" y="'+y+'" width="'+box+'" height="'+box+'" fill="#fff"/><path fill="'+ink+'" d="'+squares.join('')+'"/>');
  }

  async png() {
    const defs = Array.from(this.paths,([id,d]) => '<path id="'+id+'" d="'+d+'"/>').join('');
    const svg = '<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="'+this.width+'" height="'+this.height+'"><defs>'+defs+'</defs>'+this.elements.join('')+'</svg>';
    // Encoding directly from a new pixel surface omits EXIF, GPS, device and time tags.
    return sharp(Buffer.from(svg)).removeAlpha().png({compressionLevel:9}).toBuffer();
  }
}

let engraving: string|undefined;
export function armillary(x:number,y:number,width:number,height:number) {
  engraving ??= readFileSync(join(process.cwd(),'public/art/potato-armillary.svg'),'utf8');
  return engraving.replace('<svg ', '<svg x="'+x+'" y="'+y+'" width="'+width+'" height="'+height+'" ');
}
