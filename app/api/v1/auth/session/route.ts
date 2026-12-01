import { NextResponse } from 'next/server';
import { authFailure, currentAccount } from '@/src/server/auth';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET() {
  try {
    return NextResponse.json({ data: await currentAccount(true) }, { headers: { 'Cache-Control': 'no-store' } });
  } catch (error) { return authFailure(error); }
}
