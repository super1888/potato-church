import { headers } from 'next/headers';
import { notFound } from 'next/navigation';
import { SiteHeader, SiteFooter } from '@/src/components/atlas/SiteChrome';
import { LoginForm } from '@/src/components/composer/LoginForm';
import { authReturnPath, isLocalHost, oauthEnabled, pendingChallenge, resendSeconds } from '@/src/server/auth';

export const dynamic = 'force-dynamic';

export default async function LoginPage({ params, searchParams }: { params: Promise<{locale: string}>; searchParams: Promise<{error?: string; returnTo?: string}> }) {
  const {locale} = await params;
  if (locale !== 'zh' && locale !== 'en') notFound();
  const pending = await pendingChallenge();
  const query = await searchParams;
  const returnPath = authReturnPath(locale, query.returnTo);
  return <><SiteHeader locale={locale} path={'/login?returnTo=' + encodeURIComponent(returnPath)}/><main id="main-content">
    <LoginForm returnPath={returnPath} locale={locale} sentTo={pending?.email || null} nextSend={pending ? pending.issued + resendSeconds * 1000 : 0}
      localInbox={isLocalHost((await headers()).get('host'))} google={oauthEnabled('google')} github={oauthEnabled('github')}
      callbackError={query.error === 'oauth'}/>
    </main><SiteFooter locale={locale}/></>;
}
