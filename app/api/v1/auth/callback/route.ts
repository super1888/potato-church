import { NextResponse } from 'next/server';
import { finishOAuth, OAuthCallbackError } from '@/src/server/auth';

export const runtime = 'nodejs';

export async function GET(request: Request) {
  const params = new URL(request.url).searchParams;
  try {
    const returnPath = await finishOAuth(params.get('state'), params.get('code'));
    return NextResponse.redirect(new URL(returnPath, process.env.APP_ORIGIN), 303);
  } catch (error) {
    const path = error instanceof OAuthCallbackError ? error.loginPath : '/zh/login?error=oauth';
    return NextResponse.redirect(new URL(path, process.env.APP_ORIGIN), 303);
  }
}
