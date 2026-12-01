import { headers } from 'next/headers';
import { notFound } from 'next/navigation';
import { isLocalHost, localInboxCode } from '@/src/server/auth';

export const dynamic = 'force-dynamic';
export const metadata = { robots: 'noindex, nofollow' };

export default async function Inbox({ params }: { params: Promise<{locale: string}> }) {
  const { locale } = await params;
  if (!['zh','en'].includes(locale) || !isLocalHost((await headers()).get('host'))) notFound();
  const code = await localInboxCode();
  const zh = locale === 'zh';
  return <main><h1>{zh ? '本机测试收件箱' : 'Local test inbox'}</h1>
    {code ? <p>{zh ? '此浏览器本次请求的验证码' : 'Code for the current request in this browser'} <strong data-testid="otp-code">{code}</strong></p>
      : <p>{zh ? '此浏览器当前没有有效验证码。' : 'This browser has no active code.'}</p>}
    <a href={'/' + locale + '/login'}>{zh ? '返回登录' : 'Return to sign in'}</a></main>;
}
