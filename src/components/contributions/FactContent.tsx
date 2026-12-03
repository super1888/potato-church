import type {LocalFact,readFactLinks} from '@/src/server/local-facts';
import type {Locale} from '@/src/server/works';
import css from '../community/paper.module.css';

export function FactContent({fact,locale}:{fact:LocalFact;locale:Locale}) {
  return <><p>{fact.claim}</p><section className={css.section}>
    <h2>{locale==='en'?'Sources':'权威出处'}</h2>
    <ul className={css.referenceList}>{fact.sources.map((source,i)=><li key={i}>
      <a href={source.url} rel="noreferrer">{source.title}</a> · {source.publisher}<p>{source.locator}</p>
    </li>)}</ul>
  </section></>;
}

export function FactLinks({links,locale}:{links:Awaited<ReturnType<typeof readFactLinks>>;locale:Locale}) {
  if(!links.length) return null;
  const en=locale==='en';
  return <section className={css.section}><h2>{en?'Sourced connections':'有源互引'}</h2>
    <ul className={css.referenceList}>{links.map(link=><li key={link.id}>
      {link.workId?<><p>{link.direction==='source'?(en?'Source version':'所接版本'):(en?'Sourced addition':'有源增补')} · <a
        href={'/'+locale+'/works/'+link.workId+'?version='+link.versionId}>{link.title}</a> · {link.credit}</p>
        <p>{link.reason}</p></>:<p>{en?'Source withdrawn':'来源已撤回'}</p>}
    </li>)}</ul>
  </section>;
}
