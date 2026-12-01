import assert from 'node:assert/strict';
import {createHash, createHmac, randomUUID} from 'node:crypto';
import {createRequire} from 'node:module';
import {before, test, type TestContext} from 'node:test';
import {NextResponse} from 'next/server';
import {authFailure, issueOtp, verifyOtp} from '../src/server/auth';
import {pool, requireLocalDatabase} from '../src/server/db';

before(() => { requireLocalDatabase(); });

function simulatedAuth(t: TestContext, reply: typeof fetch) {
  const previous = {url:process.env.SUPABASE_URL, key:process.env.SUPABASE_ANON_KEY};
  process.env.SUPABASE_URL='https://auth-fixture.invalid';
  process.env.SUPABASE_ANON_KEY='local-test-key';
  t.after(() => {
    if (previous.url === undefined) delete process.env.SUPABASE_URL; else process.env.SUPABASE_URL=previous.url;
    if (previous.key === undefined) delete process.env.SUPABASE_ANON_KEY; else process.env.SUPABASE_ANON_KEY=previous.key;
  });
  t.mock.method(globalThis,'fetch',reply);
}

test('failed first cloud delivery leaves no resend cooldown; retry and concurrent cooldown work',async t=>{
  let calls=0;
  simulatedAuth(t, async () => Response.json({}, {status: ++calls===1 ? 503 : 200}));
  const email=randomUUID()+'@example.test';
  await assert.rejects(issueOtp(email,false),{status:503});
  const results=await Promise.allSettled([issueOtp(email,false),issueOtp(email,false)]);
  assert.equal(results.filter(item=>item.status==='fulfilled').length,1);
  assert.ok(results.some(item=>item.status==='rejected' && item.reason.status===429));
  assert.equal(calls,2);
});

for (const failure of ['upstream error','network timeout']) {
  test('cloud resend preserves the previous usable challenge on '+failure,async t=>{
    const email=randomUUID()+'@example.test';
    let sends=0;
    const jar=new NextResponse().cookies;
    const nextHeaders=createRequire(import.meta.url)('next/headers');
    t.mock.method(nextHeaders,'cookies',async()=>jar);
    simulatedAuth(t, async (input,init) => {
      const body=JSON.parse(String(init?.body));
      if (String(input).endsWith('/otp') && body.email===email) {
        if (++sends===1) return Response.json({});
        if (failure==='network timeout') throw new DOMException('Timed out','TimeoutError');
        return Response.json({}, {status:503});
      }
      if (String(input).endsWith('/verify') && body.email===email && body.token==='173208') {
        return Response.json({access_token:'test-session',refresh_token:'test-refresh',expires_in:3600,
          user:{id:randomUUID(),email}});
      }
      throw new Error('Unexpected simulated Auth request');
    });
    const original=await issueOtp(email,false);
    const secret=createHash('sha256').update(process.env.POTATO_SECRET!).digest();
    const hash=createHmac('sha256',secret).update('challenge\0'+original.nonce).digest('hex');
    const previous=await pool().query(`update public.auth_challenges
      set issued_at=now()-interval '65 seconds',attempts=1 where challenge_hash=$1
      returning challenge_hash,issued_at,expires_at,attempts`,[hash]);
    assert.equal(previous.rowCount,1);
    await assert.rejects(issueOtp(email,false),{status:503});
    const next=await pool().query('select challenge_hash,issued_at,expires_at,attempts from public.auth_challenges where challenge_hash=$1',[hash]);
    assert.deepEqual(next.rows,previous.rows);
    await verifyOtp(original,'173208',false);
    assert.equal(jar.get('potato_session')?.value,'test-session');
    assert.equal((await pool().query('select 1 from public.auth_challenges where challenge_hash=$1',[hash])).rowCount,0);
  });
}

test('a concurrent cloud send gets a short retry hint while a failed delivery is still in flight', async t=>{
  const email=randomUUID()+'@example.test';
  let release!: () => void, started!: () => void;
  const blocked=new Promise<void>(resolve=>{ release=resolve; });
  const dispatching=new Promise<void>(resolve=>{ started=resolve; });
  let sends=0;
  simulatedAuth(t, async () => {
    if (++sends===1) {
      started();
      await blocked;
      return Response.json({}, {status:503});
    }
    return Response.json({});
  });
  const first=issueOtp(email,false);
  try {
    await dispatching;
    await assert.rejects(issueOtp(email,false), error=>{
      const response=authFailure(error);
      return response.status===429 && response.headers.get('Retry-After')==='1';
    });
    assert.equal(sends,1);
  } finally {
    release();
    await assert.rejects(first,{status:503});
  }
  await issueOtp(email,false);
  await assert.rejects(issueOtp(email,false), error=>{
    const response=authFailure(error);
    return response.status===429 && response.headers.get('Retry-After')==='60';
  });
  assert.equal(sends,2);
});
