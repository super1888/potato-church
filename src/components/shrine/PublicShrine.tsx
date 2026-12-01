import type {Shrine} from '@/src/server/shrine';
import {ReportWork} from '../community/ReportWork';
import type {Locale} from '../community/write';
import {Line} from './Line';
import css from '../community/paper.module.css';

export function PublicShrine({shrine,locale,actor}:{shrine:Shrine;locale:Locale;actor:string|null}) {
  const en=locale==='en';
  const question=shrine.parts.find(part=>!part.isAi);
  const path='/'+locale+'/works/'+shrine.workId;
  return <><h1>{en?'From the Potato God Shrine':'土豆神坛公开档案'}</h1>
    {shrine.parts.map(part=><Line key={part.versionId} part={part} locale={locale} originalId={question?.versionId}/>)}
    <div className={css.ticket}><a href={'/'+locale+'/shrine'}>{en?'Visit the shrine':'前往土豆神坛'}</a></div>
    {actor?<ReportWork locale={locale} actor={actor} workId={shrine.workId}/>:
      <a href={'/'+locale+'/login?returnTo='+encodeURIComponent(path)}>{en?'Sign in to report this work':'登录后举报此作品'}</a>}
  </>;
}
