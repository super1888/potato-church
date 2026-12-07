import {notFound} from 'next/navigation';
import {setRequestLocale} from 'next-intl/server';
import {cookies} from 'next/headers';
import {authReturnPath,currentAccount} from '@/src/server/auth';
import {readPublicProfile} from '@/src/server/contribution-reads';
import {arrivalCookie} from '@/src/components/potato/arrival';
import {RoutePotato} from '@/src/components/potato/RoutePotato';
import {Welcome} from '@/src/components/potato/Welcome';
import '@/src/components/potato/story.css';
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
  let arrival = (await cookies()).get(arrivalCookie)?.value;
  if (arrival) {
    try { arrival = decodeURIComponent(arrival); }
    catch { arrival = undefined; }
  }
  const account = arrival && authReturnPath(locale,arrival) === arrival ?
    await currentAccount().catch(() => null) : null;
  const profile = account ? await readPublicProfile(account.id,locale).catch(() => null) : null;
  const name = profile?.nickname || (locale === 'en' ? 'little potato' : '小土豆');
  return <html lang={locale === 'zh' ? 'zh-CN' : 'en'}><body><RoutePotato/>
    {account && arrival ? <Welcome name={name} locale={locale} returnPath={arrival}/> : children}
  </body></html>;
}
