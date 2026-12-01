import {notFound} from 'next/navigation';
import {setRequestLocale} from 'next-intl/server';
import '../globals.css';

export const runtime = 'nodejs';
export const preferredRegion = 'sin1';

export function generateStaticParams() { return [{locale: 'zh'}, {locale: 'en'}]; }

export async function generateMetadata({params}: {params: Promise<{locale:string}>}) {
  const {locale} = await params;
  return {icons:{icon:'/museum-mark.svg'}, title: locale === 'en' ? 'Potato Evidence Museum' : '土豆物证档案馆',
    description: locale === 'en' ? 'A field atlas for improbable potato theories.' : '一座收藏土豆歪理与厨房物证的民间档案馆。'};
}
export default async function LocaleLayout({children, params}: {children:React.ReactNode, params:Promise<{locale:string}>}) {
  const {locale} = await params;
  if (locale !== 'zh' && locale !== 'en') notFound();
  setRequestLocale(locale);
  return <html lang={locale === 'zh' ? 'zh-CN' : 'en'}><body>{children}</body></html>;
}
