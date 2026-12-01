import { NextResponse } from 'next/server';
import { AuthError, authFailure, startOAuth } from '@/src/server/auth';
import { sameOrigin } from '@/src/server/http';

export const runtime = 'nodejs';

export async function POST(request: Request) {
  try {
    if (!sameOrigin(request)) throw new AuthError(403, 'ORIGIN_DENIED');
    const body = await request.formData();
    const url = await startOAuth(String(body.get('provider')), String(body.get('locale')), String(body.get('returnTo')));
    return NextResponse.redirect(url, 303);
  } catch (error) { return authFailure(error); }
}
