import {notFound} from 'next/navigation';
import {currentAccount} from '@/src/server/auth';
import {getReferencedVersion} from '@/src/server/community-read';
import {getWork,validId} from '@/src/server/works';
import {FactForm} from '@/src/components/contributions/FactForm';
import {SiteFooter,SiteHeader} from '@/src/components/atlas/SiteChrome';
import styles from '@/src/components/record.module.css';

export const dynamic='force-dynamic';

export default async function FieldNotes({params,searchParams}:{
  params:Promise<{locale:'zh'|'en'}>;searchParams:Promise<{source?:string;version?:string;edit?:string}>;
}) {
  const [{locale},{source,version,edit}]=await Promise.all([params,searchParams]);
  if(edit&&(!validId(edit)||source||version)||(source||version)&&(!source||!version||!validId(source)||!validId(version))) notFound();
  const path='/field-notes'+(edit?'?edit='+edit:source?'?source='+source+'&version='+version:'');
  const actor=(await currentAccount())?.id;
  const [origin,editing]=await Promise.all([source&&version?getReferencedVersion(source,version):null,edit&&actor?getWork(edit):null]);
  if(source&&(!origin?.fact||origin.state!=='available')||edit&&actor&&(!editing?.fact||editing.ownerId!==actor)) notFound();
  const en=locale==='en';
  return <><SiteHeader locale={locale} path={path}/><main id="main-content" className={styles.shell}><article className={styles.paper}>
    <h1>{editing?(en?'Revise a field note':'修订地方风物'):origin?(en?'Add to a field note':'增补地方风物'):(en?'Submit a field note':'投稿地方风物')}</h1>
    {origin&&<p><a href={'/'+locale+'/works/'+source+'?version='+version}>{origin.text}</a></p>}
    {actor?<FactForm actor={actor} locale={locale} editing={editing??undefined}
      origin={source&&version?{workId:source,versionId:version}:undefined}/>:
      <p><a href={'/'+locale+'/login?returnTo='+encodeURIComponent('/'+locale+path)}>{en?'Sign in to submit':'登录后投稿'}</a></p>}
  </article></main><SiteFooter locale={locale}/></>;
}
