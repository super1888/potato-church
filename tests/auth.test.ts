import test, {before} from 'node:test';
import assert from 'node:assert/strict';
import { createHash, createHmac, randomUUID } from 'node:crypto';
import { authReturnPath, AuthError, isLocalHost, issueOtp, normalizedEmail, verifyOtp } from '../src/server/auth';
import { pool, requireLocalDatabase } from '../src/server/db';
import { readDraft } from '../src/components/composer/draft';

before(() => { requireLocalDatabase(); });

test('local mode checks the effective database destination before opening a connection', () => {
  assert.throws(() => requireLocalDatabase('postgresql://cloud.example/production'));
  assert.throws(() => requireLocalDatabase('postgresql://127.0.0.1/test?host=cloud.example'));
  assert.equal(requireLocalDatabase('postgresql://[::1]/museum'), 'postgresql://[::1]/museum');
});

function challengeHash(nonce: string) {
  const key = createHash('sha256').update(process.env.POTATO_SECRET!).digest();
  return createHmac('sha256', key).update('challenge\0' + nonce).digest('hex');
}

test('local test access stays on the configured loopback address and refuses hosting', () => {
  const app = new URL(process.env.APP_ORIGIN!);
  assert.equal(isLocalHost(app.host), true);
  assert.equal(isLocalHost('other.example'), false);
  assert.equal(isLocalHost('other.example', 'https://other.example'), false);
  assert.equal(isLocalHost('localhost:8990', 'http://localhost:9000'), false);
  assert.equal(normalizedEmail(' Reader@Example.com '), 'reader@example.com');
  assert.equal(normalizedEmail(['reader@example.com']), null);
  const before = process.env.VERCEL;
  try { process.env.VERCEL = '1'; assert.equal(isLocalHost(app.host), false); }
  finally { if (before === undefined) delete process.env.VERCEL; else process.env.VERCEL = before; }
});

test('restore original draft language and return only to approved internal pages', () => {
  const draft = readDraft(JSON.stringify({schema:1, locale:'zh', id:'draft-a', subject:'饺子', reason:'都能下锅', conclusion:'是土豆', credit:'阿薯',
    ownerId:null, intent:'old-intent', statusUrl:'https://unrelated.example/'}), 'en');
  assert.equal(draft.reason, '都能下锅'); assert.equal(draft.locale, 'zh'); assert.equal(draft.statusUrl, null);
  assert.equal(authReturnPath('en','//unrelated.example/en/rights'), '/en/compose');
  assert.equal(authReturnPath('en','/en/rights'), '/en/rights');
  const session='/zh/shrine/'+randomUUID();
  assert.equal(authReturnPath('en',session),session);
  assert.equal(authReturnPath('zh','/en/shrine'),'/en/shrine');
  assert.equal(authReturnPath('en',session+'/extra'),'/en/compose');
  assert.equal(authReturnPath('en','/zh/compose'), '/zh/compose');
});

test('a local challenge throttles concurrent resends and produces exactly one session', async () => {
  const email = randomUUID() + '@example.test';
  const issued = await Promise.allSettled([issueOtp(email,true),issueOtp(email,true)]);
  const successful = issued.filter(item => item.status === 'fulfilled');
  assert.equal(successful.length, 1);
  assert.ok(issued.some(item => item.status === 'rejected' && item.reason instanceof AuthError && item.reason.status === 429));
  const pending = successful[0].value;
  const hash = challengeHash(pending.nonce);
  const inbox = await pool().query<{code:string}>('select code from potato_local.inbox where challenge_hash=$1',[hash]);
  assert.match(inbox.rows[0].code,/^\d{6}$/);
  const attempts = await Promise.allSettled([verifyOtp(pending, inbox.rows[0].code,true),verifyOtp(pending, inbox.rows[0].code,true)]);
  assert.equal(attempts.filter(item => item.status === 'fulfilled').length,1);
  const sessions=await pool().query('select s.token_hash from potato_local.sessions s join auth.users u on u.id=s.account_id where u.email=$1',[email]);
  assert.equal(sessions.rowCount,1);
  assert.equal((await pool().query('select 1 from potato_local.inbox where challenge_hash=$1',[hash])).rowCount,0);
});

test('spent attempt budget and elapsed challenges cannot establish a session', async () => {
  for (const scenario of ['exhausted','expired']) {
    const email = randomUUID()+'@example.test';
    const pending=await issueOtp(email,true);
    const hash = challengeHash(pending.nonce);
    const {rows}=await pool().query<{code:string}>('select code from potato_local.inbox where challenge_hash=$1',[hash]);
    if (scenario==='expired') await pool().query("update public.auth_challenges set expires_at=now()-interval '1 second' where challenge_hash=$1",[hash]);
    else {
      const wrong=rows[0].code==='000000'?'999999':'000000';
      for (let i=0;i<5;i++) await assert.rejects(verifyOtp(pending,wrong,true),AuthError);
    }
    await assert.rejects(verifyOtp(pending,rows[0].code,true), error => error instanceof AuthError && error.status === (scenario==='exhausted' ? 429 : 400));
    assert.equal((await pool().query('select id from auth.users where email=$1',[email])).rowCount,0);
  }
});

test('cloud mail uses Supabase OTP and never puts the code in the local inbox', async () => {
  const email = randomUUID()+'@example.test';
  const saved = { fetch: globalThis.fetch, url: process.env.SUPABASE_URL, key: process.env.SUPABASE_ANON_KEY };
  process.env.SUPABASE_URL = 'https://auth-fixture.invalid';
  process.env.SUPABASE_ANON_KEY = 'fixture-anonymous-key';
  try {
    globalThis.fetch = async (input, options) => {
      const url = String(input);
      const body = JSON.parse(String(options?.body));
      if (url === 'https://auth-fixture.invalid/auth/v1/otp' && body.email === email && body.create_user === true) return Response.json({});
      if (url === 'https://auth-fixture.invalid/auth/v1/verify' && body.email === email && body.type === 'email' && body.token === '123456') return Response.json({}, {status:400});
      return Response.json({}, {status:503});
    };
    const pending = await issueOtp(email,false);
    assert.equal((await pool().query('select 1 from potato_local.inbox where challenge_hash=$1', [challengeHash(pending.nonce)])).rowCount, 0);
    await assert.rejects(verifyOtp(pending,'123456',false), error => error instanceof AuthError && error.status===400);
    assert.equal((await pool().query('select 1 from auth.users where email=$1',[email])).rowCount,0);
  } finally {
    globalThis.fetch = saved.fetch;
    if (saved.url === undefined) delete process.env.SUPABASE_URL; else process.env.SUPABASE_URL = saved.url;
    if (saved.key === undefined) delete process.env.SUPABASE_ANON_KEY; else process.env.SUPABASE_ANON_KEY = saved.key;
  }
});
