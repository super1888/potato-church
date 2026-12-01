import { notFound } from 'next/navigation';
import { SiteHeader, SiteFooter } from '@/src/components/atlas/SiteChrome';
import { Composer } from '@/src/components/composer/Composer';
import { currentAccount } from '@/src/server/auth';

export const dynamic = 'force-dynamic';

export default async function ComposePage({ params }: { params: Promise<{locale: string}> }) {
  const {locale} = await params;
  if (locale !== 'zh' && locale !== 'en') notFound();
  // A paused identity service must still permit local rehearsal.
  const account = await currentAccount().catch(() => null);
  return <><SiteHeader locale={locale} path="/compose"/>
    <main id="main-content"><Composer locale={locale} initialAccount={account}/></main>
    <SiteFooter locale={locale}/></>;
}
