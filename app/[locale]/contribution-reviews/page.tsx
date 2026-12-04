import {notFound} from 'next/navigation';
import {currentAccount} from '@/src/server/auth';
import {readReviewQueue} from '@/src/server/contribution-reads';
import {validId,WorkError} from '@/src/server/works';
import {FactContent} from '@/src/components/contributions/FactContent';
import {DecisionForm,RegisterForm} from '@/src/components/contributions/RankForms';
import {RecipeContent} from '@/src/components/kitchen/RecipeContent';
import {SiteFooter,SiteHeader} from '@/src/components/atlas/SiteChrome';
import styles from '@/src/components/record.module.css';
import css from '@/src/components/community/paper.module.css';

export const dynamic='force-dynamic';

export default async function ContributionReviews({params,searchParams}:{
  params:Promise<{locale:'zh'|'en'}>;searchParams:Promise<{case?:string}>;
}) {
  const [{locale},{case:id}]=await Promise.all([params,searchParams]);
  const path='/contribution-reviews';
  if(id&&!validId(id)) notFound();
  const actor=(await currentAccount(true))?.id;
  const en=locale==='en';
  let queue;
  if(actor) {
    try {queue=await readReviewQueue(actor,id);}
    catch(error) {if(error instanceof WorkError&&[403,404].includes(error.status)) notFound();throw error;}
  }
  return <><SiteHeader locale={locale} path={path}/><main className={styles.shell} id="main-content"><article className={styles.paper}>
    <h1>{en?'Contribution reviews':'贡献核定与复核'}</h1>
    {actor&&queue?<>
      {queue.cases.length?<section className={css.section}><h2>{en?'Cases you can handle':'可处理的案件'}</h2>
        {queue.cases.map(item=><article className={css.panel} key={item.id}><h3>{item.title??item.text??(en?'Contribution case':'贡献案件')}</h3>
          <p>{item.credit} · {item.versionId}</p>
          {item.text&&!item.fact&&<blockquote>{item.text}</blockquote>}
          {item.fact&&<FactContent fact={item.fact} locale={locale}/>}
          {item.recipe&&<RecipeContent recipe={item.recipe} locale={locale} language={locale}/>}
          {item.originalVersionId&&<><p>{en?'Referenced version':'所接版本'} · {item.originalVersionId}</p>
            <blockquote>{item.originalText}</blockquote><p>{item.referenceReason}</p></>}
          <p>{en?'Reason submitted':'提请理由'} · {item.reason}</p>
          {item.holdReason&&<p>{en?'Pending review':'暂挂'} · {item.holdReason}</p>}
          <DecisionForm actor={actor} locale={locale} id={item.id} qualification={item.kind==='qualification'}
            report={item.kind==='report'||item.kind==='work_report'} workItems={item.workItems??undefined}
            target={item.target} hasSources={Boolean(item.fact)}/>
        </article>)}</section>:<p>{en?'There are no cases assigned to your role.':'当前没有你的角色可处理的案件。'}</p>}
      {queue.roles.editor&&!id&&<section className={css.section}><h2>{en?'Contribution candidates':'待核定的贡献'}</h2>
        <RegisterForm actor={actor} locale={locale}/>
        <ul className={css.referenceList}>{queue.candidates.map(item=><li key={item.id}><p>{item.title} · {item.credit}</p>
          <RegisterForm actor={actor} locale={locale} versionId={item.id} kind={item.kind}/>
        </li>)}</ul>
      </section>}
    </>:<p><a href={'/'+locale+'/login?returnTo='+encodeURIComponent('/'+locale+path)}>{en?'Sign in to review':'登录后处理'}</a></p>}
  </article></main><SiteFooter locale={locale}/></>;
}
