import { NextResponse } from 'next/server';
import { authBody, AuthError, authFailure, completeOtp } from '@/src/server/auth';
import { sameOrigin } from '@/src/server/http';

export const runtime = 'nodejs';

export async function POST(request: Request) {
  try {
    if (!sameOrigin(request)) throw new AuthError(403, 'ORIGIN_DENIED');
    const body = await authBody(request);
    if (typeof body.code !== 'string') throw new AuthError(422, 'INVALID_CODE');
    await completeOtp(body.code);
    return NextResponse.json({ data: { authenticated: true } }, { headers: { 'Cache-Control': 'no-store' } });
  } catch (error) { return authFailure(error); }
}
