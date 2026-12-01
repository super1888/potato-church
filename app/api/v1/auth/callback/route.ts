import { NextResponse } from 'next/server';
import { finishOAuth } from '@/src/server/auth';

export const runtime = 'nodejs';

export async function GET(request: Request) {
  const params = new URL(request.url).searchParams;
  try {
    const returnPath = await finishOAuth(params.get('state'), params.get('code'));
    return NextResponse.redirect(new URL(returnPath, process.env.APP_ORIGIN), 303);
  } catch {
    return NextResponse.redirect(new URL('/zh/login?error=oauth', process.env.APP_ORIGIN), 303);
  }
}
