// Loaded only by the separate Next process in cloud-session.spec.ts. Never contact Supabase.
const originalFetch = globalThis.fetch;
globalThis.fetch = async function fixtureFetch(input, options) {
  const url = new URL(typeof input === 'string' || input instanceof URL ? input : input.url);
  if (url.origin !== 'https://auth-fixture.invalid') return originalFetch(input, options);
  const account = {id: process.env.FIXTURE_AUTHOR, email: 'writer@example.test'};
  if (url.pathname === '/auth/v1/user') {
    const access = new Headers(options?.headers || input.headers).get('authorization');
    return access === 'Bearer fresh-access' ? Response.json(account) : Response.json({}, {status:401});
  }
  if (url.pathname === '/auth/v1/token' && url.searchParams.get('grant_type') === 'refresh_token') {
    const {refresh_token} = JSON.parse(options.body);
    if (refresh_token === 'provider-unavailable') return Response.json({}, {status:503});
    if (refresh_token === 'valid-refresh') return Response.json({
      access_token:'fresh-access', refresh_token:'rotated-refresh', expires_in:3600, user:account,
    });
    return Response.json({}, {status:400});
  }
  throw new Error('Unexpected call to the isolated Auth fixture');
};
