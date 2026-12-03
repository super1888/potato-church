import {NextRequest, NextResponse} from 'next/server';
import {cloudAccount, exchangeRefresh} from './src/server/auth';
import {sameOrigin} from './src/server/http';

// Server Components cannot write cookies. Refresh on the way into an author-aware page,
// so both the current render and the next request receive the rotated credentials.
export async function middleware(request: NextRequest) {
  const refresh = request.cookies.get('potato_refresh')?.value;
  if (process.env.POTATO_MODE === 'local' || !refresh) return NextResponse.next();
  if (request.method !== 'GET' && request.method !== 'HEAD' && !sameOrigin(request)) return NextResponse.next();
  try {
    const access = request.cookies.get('potato_session')?.value;
    if (access && await cloudAccount(access)) return NextResponse.next();
    const session = await exchangeRefresh(refresh);
    for (const cookie of session.cookies) request.cookies.set(cookie.name, cookie.value);
    const response = NextResponse.next({request: {headers: request.headers}});
    for (const cookie of session.cookies) response.cookies.set(cookie);
    return response;
  } catch {
    // Keep public reading and local drafting available during an Auth outage.
    // A failed exchange must never replace cookies from a concurrent successful refresh.
    return NextResponse.next();
  }
}

export const config = {
  runtime: 'nodejs',
  regions: ['sin1'],
  matcher: ['/:locale(zh|en)/works/:id', '/:locale(zh|en)/duos/:id', '/:locale(zh|en)/shrine/:id?', '/:locale(zh|en)/rights', '/:locale(zh|en)/admin/ai-budget', '/:locale(zh|en)/compose', '/:locale(zh|en)/kitchen',
    '/:locale(zh|en)/passport/:id?', '/:locale(zh|en)/field-notes', '/:locale(zh|en)/contribution-reviews'],
};
