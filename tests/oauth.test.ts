import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import test, {type TestContext} from 'node:test';
import nextHeaders from 'next/headers';
import {NextResponse} from 'next/server';
import {finishOAuth, startOAuth} from '../src/server/auth';

function oauthFixture(t: TestContext) {
  const config = {
    POTATO_MODE:'supabase', POTATO_SECRET:'x'.repeat(32), APP_ORIGIN:'https://museum.example',
    SUPABASE_URL:'https://auth-fixture.invalid', SUPABASE_ANON_KEY:'fixture',
    POTATO_OAUTH_GOOGLE:'true', POTATO_OAUTH_GITHUB:'true',
  };
  const saved = new Map(Object.keys(config).map(key => [key, process.env[key]]));
  Object.assign(process.env,config);
  t.after(() => {
    for (const [key, value] of saved) {
      if (value === undefined) delete process.env[key]; else process.env[key] = value;
    }
  });
  const jar = new NextResponse().cookies;
  t.mock.method(nextHeaders, 'cookies', async () => jar);
  return jar;
}

test('OAuth fixes the site callback and verifies PKCE before restoring the original locale and session', async t => {
  const jar = oauthFixture(t);
  const url = await startOAuth('google','en','/zh/rights');
  assert.equal(url.origin+url.pathname, 'https://auth-fixture.invalid/auth/v1/authorize');
  assert.equal(url.searchParams.get('provider'),'google');
  assert.equal(url.searchParams.get('code_challenge_method'),'s256');
  const callback = new URL(url.searchParams.get('redirect_to')!);
  assert.equal(callback.origin+callback.pathname, 'https://museum.example/api/v1/auth/callback');
  const state = callback.searchParams.get('state');
  assert.match(state!, /^[A-Za-z0-9_-]{43}$/);
  assert.deepEqual([...callback.searchParams.keys()], ['state']);
  assert.equal(jar.get('potato_oauth')?.httpOnly, true);
  assert.equal(jar.get('potato_oauth')?.secure, true);
  let exchanges = 0;
  t.mock.method(globalThis,'fetch',async (input: string, init: RequestInit) => {
    exchanges++;
    assert.equal(String(input),'https://auth-fixture.invalid/auth/v1/token?grant_type=pkce');
    assert.equal(init.method,'POST');
    const body = JSON.parse(String(init.body));
    assert.equal(body.auth_code,'provider-code');
    assert.equal(createHash('sha256').update(body.code_verifier).digest('base64url'),url.searchParams.get('code_challenge'));
    return Response.json({access_token:'fixture-access',refresh_token:'fixture-refresh',user:{id:'fixture-user',email:'writer@example.test'}});
  });
  assert.equal(await finishOAuth(state, 'provider-code'), '/zh/rights');
  assert.equal(exchanges,1);
  assert.equal(jar.get('potato_session')?.value,'fixture-access');
  assert.equal(jar.get('potato_refresh')?.value,'fixture-refresh');
  await assert.rejects(finishOAuth(state,'provider-code'),{status:400,code:'INVALID_CALLBACK'});
  assert.equal(exchanges,1);
});

test('OAuth rejects a disabled provider, mismatched state or expired callback before contacting the provider', async t => {
  oauthFixture(t);
  const calls = t.mock.method(globalThis,'fetch',async () => { throw Error('unexpected exchange'); });
  process.env.POTATO_OAUTH_GOOGLE = 'false';
  await assert.rejects(startOAuth('google','en'),{status:404,code:'NOT_FOUND'});
  const start = () => startOAuth('github','en','https://unrelated.example/');
  await start();
  await assert.rejects(finishOAuth('different-state','provider-code'),{status:400,code:'INVALID_CALLBACK'});
  const url = await start();
  const state = new URL(url.searchParams.get('redirect_to')!).searchParams.get('state');
  const later = Date.now() + 601_000;
  t.mock.method(Date,'now',() => later);
  await assert.rejects(finishOAuth(state,'provider-code'),{status:400,code:'INVALID_CALLBACK'});
  assert.equal(calls.mock.callCount(),0);
});

test('cancelled and failed callbacks restore only the signed login language and return path', async t => {
  const {GET} = await import('../app/api/v1/auth/callback/route');
  const jar = oauthFixture(t);
  t.mock.method(globalThis, 'fetch', async () => Response.json({}, {status:503}));
  const callback = (query:string) => GET(new Request('https://museum.example/api/v1/auth/callback?'+query));
  for (const cancelled of [true,false]) {
    const start = await startOAuth('google','en','/zh/rights');
    const url = new URL(start.searchParams.get('redirect_to')!);
    const query = new URLSearchParams({state:url.searchParams.get('state')!,locale:'zh',returnTo:'https://untrusted.example'});
    if (!cancelled) query.set('code','fixture-code');
    const response = await callback(query.toString());
    assert.equal(response.status,303);
    assert.equal(response.headers.get('Location'),'https://museum.example/en/login?error=oauth&returnTo=%2Fzh%2Frights');
  }
  for (const cookie of ['absent','damaged','expired']) {
    if (cookie==='damaged') jar.set('potato_oauth','invalid');
    if (cookie==='expired') {
      await startOAuth('google','en','/en/rights');
      const late = Date.now()+601_000;
      t.mock.method(Date,'now',()=>late);
    }
    const response=await callback('locale=en&returnTo=%2Fen%2Frights');
    assert.equal(response.headers.get('Location'),'https://museum.example/zh/login?error=oauth');
  }
});
