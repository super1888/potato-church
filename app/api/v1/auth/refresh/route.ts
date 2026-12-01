import { NextResponse } from 'next/server';
import { AuthError, authFailure, refreshCloud } from '@/src/server/auth';
import { sameOrigin } from '@/src/server/http';

export const runtime = 'nodejs';

export async function POST(request: Request) {
  try {
    if (!sameOrigin(request)) throw new AuthError(403, 'ORIGIN_DENIED');
    await refreshCloud();
    return NextResponse.json({ data: { authenticated: true } }, { headers: { 'Cache-Control': 'no-store' } });
  } catch (error) { return authFailure(error); }
}
