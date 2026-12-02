import type {Metadata} from 'next';
import type {Locale} from './works';

type Kind='home'|'single'|'duo'|'shrine';
const copy = {
  zh: {site:'土豆物证档案馆', home:'馆藏目录', single:'单作档案', duo:'双人接话卡', shrine:'土豆神坛档案',
    description:'循馆藏链接，查看当前开放的档案与出处。',alt:'土豆物证档案馆的首方博物版画'},
  en: {site:'Potato Evidence Museum', home:'Collection catalogue', single:'Individual work', duo:'Two-voice card', shrine:'Potato God shrine record',
    description:'Follow the museum link to read the current record and its sources.',alt:'An original engraved plate from the Potato Evidence Museum'},
};

export function sourceUrl(locale:Locale,id?:string) {
  return new URL('/'+locale+(id?'/works/'+id.toLowerCase():''),process.env.APP_ORIGIN).href;
}

export function shareMetadata(locale:Locale,kind:Kind,id?:string):Metadata {
  const t=copy[locale];
  const url=sourceUrl(locale,id);
  const title=t[kind]+' · '+t.site;
  const image={url:new URL('/api/v1/og/'+(id??'home')+'?locale='+locale,url).href,
    width:1200,height:630,type:'image/png',alt:t.alt+' · '+t[kind]};
  return {title,description:t.description,alternates:{canonical:url},
    openGraph:{type:'website',locale:locale==='zh'?'zh_CN':'en_US',siteName:t.site,title,description:t.description,url,images:[image]},
    twitter:{card:'summary_large_image',title,description:t.description,images:[image]}};
}
