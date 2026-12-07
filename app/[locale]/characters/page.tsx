import {notFound} from 'next/navigation';
import {CastStage} from '@/src/components/potato/cast/CastStage';
import '@/src/components/potato/cast/cast.css';

type Props = {params:Promise<{locale:string}>};

export async function generateMetadata({params}:Props) {
  const {locale} = await params;
  return {
    title:locale === 'en' ? 'The Potato Cast · Potato Church' : '土豆剧团 · 角色预览',
    description:locale === 'en' ? 'Meet the seven Potato Church performers.' : '点一点，认识土豆神教里七个不一样的角色。',
    robots:{index:false,follow:false},
  };
}

export default async function CharactersPage({params}:Props) {
  const {locale} = await params;
  if (locale !== 'zh' && locale !== 'en') notFound();
  const en = locale === 'en';
  return <div className="cast-review">
    <a className="cast-skip" href="#cast-main">{en ? 'Skip to the stage' : '跳至角色舞台'}</a>
    <header className="cast-header">
      <div className="cast-brand">
        <span className="cast-brand-mark" aria-hidden="true">✿</span>
        {en ? 'Potato Church' : '土豆神教'}
      </div>
      <nav aria-label={en ? 'Character artwork' : '角色资料'}>
        <a href="/art/characters/model-sheet.png" target="_blank" rel="noreferrer">
          {en ? 'Model sheet' : '角色设定图'} <span aria-hidden="true">↗</span>
        </a>
        <a href="/art/characters/silhouettes.png" target="_blank" rel="noreferrer">
          {en ? 'Silhouettes' : '剪影对比'} <span aria-hidden="true">↗</span>
        </a>
        <a className="cast-locale" href={en ? '/zh/characters' : '/en/characters'} hrefLang={en ? 'zh' : 'en'} lang={en ? 'zh-CN' : 'en'}>
          {en ? '中文' : 'EN'}
        </a>
      </nav>
    </header>
    <main id="cast-main" className="cast-main" tabIndex={-1}>
      <div className="cast-heading">
        <h1>{en ? 'The Potato Cast' : '土豆剧团'}</h1>
        <p>{en ? 'Pick a potato. See what they do.' : '点一个角色，看看它的反应。'}</p>
      </div>
      <CastStage locale={locale}/>
    </main>
  </div>;
}
