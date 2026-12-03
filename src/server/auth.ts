import {officialAiId} from './official-ai';
import { createCipheriv, createDecipheriv, createHash, createHmac, randomBytes, randomInt, randomUUID } from 'node:crypto';
import { cookies, headers } from 'next/headers';
import { NextResponse } from 'next/server';
import { pool } from './db';

type Account = { id: string; email: string };
type Pending = { email: string; nonce: string; expires: number; issued: number };
type CloudSession = { access_token?: string; refresh_token?: string; expires_in?: number; user?: Account };
export const resendSeconds = 60;
const challengeSeconds = 600;
const sessionSeconds = 30 * 86400;
const names = { pending: 'potato_challenge', session: 'potato_session', refresh: 'potato_refresh', oauth: 'potato_oauth' };

export class AuthError extends Error {
  constructor(readonly status: number, readonly code: string, readonly retryAfter?: number) { super(code); }
}
export function authFailure(error: unknown) {
  const failure = error instanceof AuthError ? error : new AuthError(503, 'AUTH_UNAVAILABLE');
  return NextResponse.json({ error: { code: failure.code, messageKey: failure.code }, requestId: randomUUID() }, {
    status: failure.status,
    headers: { 'Cache-Control': 'no-store', ...(failure.status === 429 ? { 'Retry-After': String(failure.retryAfter ?? resendSeconds) } : {}) },
  });
}
function secret() {
  const value = process.env.POTATO_SECRET;
  if (!value || Buffer.byteLength(value) < 32) throw new AuthError(503, 'AUTH_UNAVAILABLE');
  return createHash('sha256').update(value).digest();
}
const digest = (label: string, value: string) => createHmac('sha256', secret()).update(label + '\0' + value).digest('hex');
function seal(value: object) {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', secret(), iv);
  return Buffer.concat([iv, cipher.update(JSON.stringify(value), 'utf8'), cipher.final(), cipher.getAuthTag()]).toString('base64url');
}
function unseal<T>(value?: string): T | null {
  if (!value) return null;
  try {
    const buffer = Buffer.from(value, 'base64url');
    const cipher = createDecipheriv('aes-256-gcm', secret(), buffer.subarray(0, 12));
    cipher.setAuthTag(buffer.subarray(-16));
    return JSON.parse(Buffer.concat([cipher.update(buffer.subarray(12, -16)), cipher.final()]).toString()) as T;
  } catch { return null; }
}
export function normalizedEmail(input: unknown) {
  if (typeof input !== 'string') return null;
  const email = input.trim().toLowerCase();
  return email.length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ? email : null;
}
export function isLocalHost(host: string | null, origin = process.env.APP_ORIGIN) {
  if (process.env.POTATO_MODE !== 'local' || process.env.VERCEL || !host || !origin) return false;
  try {
    const configured = new URL(origin);
    return ['http:', 'https:'].includes(configured.protocol)
      && ['localhost', '127.0.0.1', '[::1]'].includes(configured.hostname)
      && configured.host === host.toLowerCase();
  } catch { return false; }
}
async function localMode() {
  if (process.env.POTATO_MODE !== 'local') return false;
  if (!isLocalHost((await headers()).get('host'))) throw new AuthError(404, 'NOT_FOUND');
  return true;
}
const cookieOptions = (maxAge: number) => ({
  httpOnly: true, secure: process.env.POTATO_MODE !== 'local' || !!process.env.VERCEL,
  sameSite: 'lax' as const, maxAge, path: '/',
});
function cloudConfig() {
  const url = process.env.SUPABASE_URL;
  const key = process.env.SUPABASE_ANON_KEY;
  if (!url || !key || !url.startsWith('https://')) throw new AuthError(503, 'AUTH_UNAVAILABLE');
  return { base: url.replace(/\/$/, '') + '/auth/v1', key };
}
async function cloud(path: string, body?: object, access?: string): Promise<Response> {
  const { base, key } = cloudConfig();
  return fetch(base + path, {
    method: body ? 'POST' : 'GET', cache: 'no-store', signal: AbortSignal.timeout(8000),
    headers: { apikey: key, Authorization: 'Bearer ' + (access || key), 'Content-Type': 'application/json' },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
}
async function readCloudSession(response: Response) {
  if (!response.ok) throw new AuthError(response.status === 429 ? 429 : response.status >= 500 ? 503 : 400,
    response.status === 429 ? 'RATE_LIMIT' : response.status >= 500 ? 'AUTH_UNAVAILABLE' : 'INVALID_CODE');
  const value: CloudSession = await response.json();
  if (typeof value.user?.id==='string' && value.user.id.toLowerCase()===officialAiId) throw new AuthError(403,'LOGIN_REQUIRED');
  if (!value.access_token || !value.refresh_token || !value.user?.id || !value.user.email) {
    throw new AuthError(503, 'AUTH_UNAVAILABLE');
  }
  return {
    account: {id: value.user.id, email: value.user.email},
    cookies: [
      {name: names.session, value: value.access_token, ...cookieOptions(value.expires_in || 3600)},
      {name: names.refresh, value: value.refresh_token, ...cookieOptions(sessionSeconds)},
    ],
  };
}
async function saveCloudSession(response: Response) {
  const session = await readCloudSession(response);
  const jar = await cookies();
  for (const cookie of session.cookies) jar.set(cookie);
}
export async function cloudAccount(token: string): Promise<Account | null> {
  const response = await cloud('/user', undefined, token);
  if (response.status === 401 || response.status === 403) return null;
  if (!response.ok) throw new AuthError(503, 'AUTH_UNAVAILABLE');
  const account: Account = await response.json();
  return typeof account.id==='string' && account.id && account.id.toLowerCase()!==officialAiId && account.email ? { id: account.id, email: account.email } : null;
}
export async function exchangeRefresh(token: string) {
  const response = await cloud('/token?grant_type=refresh_token', {refresh_token: token});
  if ([400,401,403].includes(response.status)) throw new AuthError(401, 'LOGIN_REQUIRED');
  return readCloudSession(response);
}
export async function currentAccount(renew = false): Promise<Account | null> {
  const jar = await cookies();
  const token = jar.get(names.session)?.value;
  if (process.env.POTATO_MODE === 'local') {
    if (!token || !(await localMode())) return null;
    const { rows } = await pool().query<Account>(`select u.id, u.email from potato_local.sessions s
      join auth.users u on u.id=s.account_id where s.token_hash=$1 and s.expires_at>now()`, [digest('session', token)]);
    return rows[0]?.id===officialAiId ? null : rows[0] || null;
  }
  const account = token ? await cloudAccount(token) : null;
  // Route Handlers can persist rotated cookies; read-only Server Components use middleware.
  if (account || !renew || !jar.has(names.refresh)) return account;
  try { return await refreshCloud(); }
  catch (error) {
    if (error instanceof AuthError && error.status === 401) return null;
    throw error;
  }
}
export async function refreshCloud() {
  if (await localMode()) throw new AuthError(401, 'LOGIN_REQUIRED');
  const jar = await cookies();
  const token = jar.get(names.refresh)?.value;
  if (!token) throw new AuthError(401, 'LOGIN_REQUIRED');
  const session = await exchangeRefresh(token);
  for (const cookie of session.cookies) jar.set(cookie);
  return session.account;
}
export async function pendingChallenge() {
  const value = unseal<Pending>((await cookies()).get(names.pending)?.value);
  return value && value.expires > Date.now() ? value : null;
}
async function deliverCloudOtp(email: string, emailKey: string, hash: string) {
  const db = pool();
  // A crashed sender releases its slot after 30 seconds; the provider request has an 8-second deadline.
  await db.query('delete from public.otp_dispatches where lease_until <= now()');
  const claim = await db.query(`insert into public.otp_dispatches(email_key,attempt_hash,lease_until)
    values ($1,$2,now()+interval '30 seconds') on conflict (email_key) do nothing`, [emailKey,hash]);
  if (!claim.rowCount) throw new AuthError(429, 'MAIL_IN_FLIGHT', 1);
  try {
    await db.query('delete from public.auth_challenges where expires_at <= now()');
    const recent = await db.query(`select 1 from public.auth_challenges
      where email_key=$1 and issued_at > now()-interval '60 seconds'`, [emailKey]);
    if (recent.rowCount) throw new AuthError(429, 'RATE_LIMIT');

    let response: Response;
    try { response = await cloud('/otp', {email, create_user: true}); }
    catch { throw new AuthError(503, 'MAIL_UNAVAILABLE'); }
    if (response.status === 429) throw new AuthError(429, 'RATE_LIMIT');
    if (!response.ok) throw new AuthError(503, 'MAIL_UNAVAILABLE');

    // Publish only after provider acceptance. A stale sender cannot supersede a newer attempt.
    const activated = await db.query(`with sent as (
      delete from public.otp_dispatches where email_key=$1 and attempt_hash=$2 returning email_key
    ) insert into public.auth_challenges(email_key,challenge_hash,expires_at)
      select email_key,$2,now()+interval '10 minutes' from sent
      on conflict (email_key) do update set challenge_hash=excluded.challenge_hash,
        issued_at=excluded.issued_at,expires_at=excluded.expires_at,attempts=0`, [emailKey,hash]);
    if (!activated.rowCount) throw new AuthError(503, 'MAIL_UNAVAILABLE');
  } catch (error) {
    await db.query('delete from public.otp_dispatches where email_key=$1 and attempt_hash=$2', [emailKey,hash]);
    throw error;
  }
}
async function deliverLocalOtp(emailKey: string, hash: string) {
  const db = await pool().connect();
  try {
    await db.query('begin');
    await db.query('delete from public.auth_challenges where expires_at < now()');
    const { rowCount } = await db.query(`insert into public.auth_challenges(email_key,challenge_hash,expires_at)
      values ($1,$2,now()+interval '10 minutes') on conflict (email_key) do update
      set challenge_hash=excluded.challenge_hash,issued_at=now(),expires_at=excluded.expires_at,attempts=0
      where auth_challenges.issued_at <= now()-interval '60 seconds'`, [emailKey, hash]);
    if (!rowCount) throw new AuthError(429, 'RATE_LIMIT');
    await db.query('delete from potato_local.inbox where expires_at <= now()');
    await db.query(`insert into potato_local.inbox(challenge_hash,code,expires_at)
        values($1,$2,now()+interval '10 minutes')`, [hash, String(randomInt(1000000)).padStart(6, '0')]);
    await db.query('commit');
  } catch (error) { await db.query('rollback'); throw error; }
  finally { db.release(); }
}
export async function issueOtp(email: string, local: boolean): Promise<Pending> {
  const nonce = randomBytes(32).toString('base64url');
  const hash = digest('challenge', nonce);
  const emailKey = digest('email', email);
  if (local) await deliverLocalOtp(emailKey, hash);
  else await deliverCloudOtp(email, emailKey, hash);
  const issued = Date.now();
  return {email, nonce, issued, expires: issued + challengeSeconds * 1000};
}
export async function startOtp(email: string) {
  const pending = await issueOtp(email, await localMode());
  (await cookies()).set(names.pending, seal(pending), cookieOptions(challengeSeconds));
}
export async function verifyOtp(pending: Pending, code: string, local: boolean) {
  const hash = digest('challenge', pending.nonce);
  const gate = await pool().query(`update public.auth_challenges set attempts=attempts+1
    where email_key=$1 and challenge_hash=$2 and expires_at>now() and attempts<5 returning 1`,
    [digest('email', pending.email), hash]);
  if (pending.expires <= Date.now()) throw new AuthError(400, 'INVALID_CODE');
  if (!gate.rowCount) {
    const spent = await pool().query('select 1 from public.auth_challenges where challenge_hash=$1 and expires_at>now() and attempts>=5', [hash]);
    if (spent.rowCount) throw new AuthError(429, 'VERIFY_LIMIT');
    throw new AuthError(400, 'INVALID_CODE');
  }
  if (!local) {
    await saveCloudSession(await cloud('/verify', { email: pending.email, token: code, type: 'email' }));
    await pool().query('delete from public.auth_challenges where challenge_hash=$1', [hash]);
    return;
  }
  const db = await pool().connect();
  const token = randomBytes(32).toString('base64url');
  try {
    await db.query('begin');
    const claim = await db.query(`delete from public.auth_challenges c using potato_local.inbox i
      where c.challenge_hash=$1 and i.challenge_hash=c.challenge_hash and i.code=$2
      and c.expires_at>now() returning c.email_key`, [hash, code]);
    if (!claim.rowCount) throw new AuthError(400, 'INVALID_CODE');
    await db.query('delete from potato_local.inbox where challenge_hash=$1', [hash]);
    const user = await db.query<{ id: string }>(`insert into auth.users(email) values ($1)
      on conflict(email) do update set email=excluded.email returning id`, [pending.email]);
    await db.query('delete from potato_local.sessions where expires_at<=now()');
    await db.query(`insert into potato_local.sessions(token_hash,account_id,expires_at)
      values ($1,$2,now()+interval '30 days')`, [digest('session', token), user.rows[0].id]);
    await db.query('commit');
  } catch (error) { await db.query('rollback'); throw error; }
  finally { db.release(); }
  return token;
}
export async function completeOtp(code: string) {
  const pending = await pendingChallenge();
  if (!pending || !/^\d{6}$/.test(code)) throw new AuthError(400, 'INVALID_CODE');
  const token = await verifyOtp(pending, code, await localMode());
  const jar = await cookies();
  if (token) jar.set(names.session, token, cookieOptions(sessionSeconds));
  jar.delete(names.pending);
}
export async function localInboxCode() {
  if (!(await localMode())) return null;
  const requestHeaders = await headers();
  if (requestHeaders.get('sec-fetch-site') === 'cross-site') return null;
  const pending = await pendingChallenge();
  if (!pending) return null;
  const { rows } = await pool().query<{ code: string }>(`select i.code from potato_local.inbox i
    join public.auth_challenges c using (challenge_hash) where i.challenge_hash=$1 and c.attempts<5
    and c.expires_at>now()`, [digest('challenge', pending.nonce)]);
  return rows[0]?.code || null;
}
export function oauthEnabled(provider: string) {
  return process.env.POTATO_MODE !== 'local' && !!process.env.SUPABASE_URL && !!process.env.SUPABASE_ANON_KEY
    && ((provider === 'google' && process.env.POTATO_OAUTH_GOOGLE === 'true') ||
        (provider === 'github' && process.env.POTATO_OAUTH_GITHUB === 'true'));
}
export function authReturnPath(locale: string, path: unknown) {
  const fallback = '/' + locale + '/compose';
  // Preserve the originating route when a reader changes the sign-in screen's language.
  if (typeof path === 'string' && /^\/(zh|en)\/(?:rights|compose|shrine|admin\/ai-budget|(?:works|duos|shrine)\/[a-f0-9-]{36})$/.test(path)) return path;
  if (typeof path === 'string' && /^\/(zh|en)\/kitchen(?:\?(?:(?:claim|edit)=[a-f0-9-]{36}|source=[a-f0-9-]{36}&version=[a-f0-9-]{36}))?$/.test(path)) return path;
  if (typeof path === 'string' && /^\/(zh|en)\/(?:passport(?:\/[a-f0-9-]{36})?|contribution-reviews|field-notes(?:\?(?:edit=[a-f0-9-]{36}|source=[a-f0-9-]{36}&version=[a-f0-9-]{36}))?)$/.test(path)) return path;
  return fallback;
}
export async function startOAuth(provider: string, locale: string, returnTo?: string) {
  if (!oauthEnabled(provider) || !['zh','en'].includes(locale)) throw new AuthError(404, 'NOT_FOUND');
  const origin = process.env.APP_ORIGIN;
  if (!origin?.startsWith('https://')) throw new AuthError(503, 'AUTH_UNAVAILABLE');
  const verifier = randomBytes(48).toString('base64url');
  const state = randomBytes(32).toString('base64url');
  const callback = new URL('/api/v1/auth/callback', origin);
  callback.searchParams.set('state', state);
  const url = new URL(cloudConfig().base + '/authorize');
  url.search = new URLSearchParams({ provider, redirect_to: callback.href,
    code_challenge: createHash('sha256').update(verifier).digest('base64url'), code_challenge_method: 's256' }).toString();
  (await cookies()).set(names.oauth, seal({ state, verifier, locale, returnTo: authReturnPath(locale, returnTo), expires: Date.now() + 600000 }), cookieOptions(600));
  return url;
}
export class OAuthCallbackError extends AuthError {
  constructor(readonly loginPath: string) { super(400, 'INVALID_CALLBACK'); }
}

export async function finishOAuth(state: string | null, code: string | null) {
  const jar = await cookies();
  const info = unseal<{state:string; verifier:string; locale:string; returnTo:unknown; expires:number}>(jar.get(names.oauth)?.value);
  jar.delete(names.oauth);
  if (!info || !Number.isFinite(info.expires) || info.expires <= Date.now() || !['zh','en'].includes(info.locale)) {
    throw new OAuthCallbackError('/zh/login?error=oauth');
  }
  const returnPath = authReturnPath(info.locale, info.returnTo);
  const failure = new OAuthCallbackError('/' + info.locale + '/login?' + new URLSearchParams({error:'oauth', returnTo:returnPath}));
  if (!state || !code || state !== info.state) throw failure;
  try {
    await saveCloudSession(await cloud('/token?grant_type=pkce', { auth_code: code, code_verifier: info.verifier }));
  } catch { throw failure; }
  return returnPath;
}

export async function authBody(request: Request) {
  if (!request.headers.get('content-type')?.startsWith('application/json')) throw new AuthError(400, 'INVALID_BODY');
  try {
    const body: unknown = await request.json();
    if (!body || typeof body !== 'object' || Array.isArray(body)) throw new Error();
    return body as Record<string, unknown>;
  } catch { throw new AuthError(400, 'INVALID_BODY'); }
}
