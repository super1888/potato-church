import { NextResponse } from 'next/server';
import { authBody, AuthError, authFailure, normalizedEmail, resendSeconds, startOtp } from '@/src/server/auth';
import { sameOrigin } from '@/src/server/http';

export const runtime = 'nodejs';

export async function POST(request: Request) {
  try {
    if (!sameOrigin(request)) throw new AuthError(403, 'ORIGIN_DENIED');
    const body = await authBody(request);
    const email = normalizedEmail(body.email);
    if (!email) throw new AuthError(422, 'INVALID_EMAIL');
    await startOtp(email);
    return NextResponse.json({ data: { retryAfter: resendSeconds } }, { status: 202, headers: { 'Cache-Control': 'no-store' } });
  } catch (error) { return authFailure(error); }
}
