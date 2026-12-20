import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openDb } from '../server/db.ts';
import { buildApp } from '../server/app.ts';
import { workosConfig } from '../server/workos.ts';

test('WorkOS uses PKCE, isolates self-service accounts and disables password bypass', async () => {
  assert.throws(() => workosConfig({ WORKOS_CLIENT_ID: 'partial' }));
  const config = workosConfig({
    WORKOS_CLIENT_ID: 'client_test',
    WORKOS_API_KEY: 'sk_test',
    WORKOS_COOKIE_PASSWORD: 's'.repeat(32),
    WORKOS_OWNER_EMAIL: 'owner@example.org',
  })!;
  const db = await openDb({});
  const user = { id: 'user_a', email: 'owner@example.org', emailVerified: true, firstName: 'A' };
  let verifier = '',
    refresh = false;
  Object.assign(config.kit, {
    authenticateWithCode: async (options: { codeVerifier: string }) => {
      verifier = options.codeVerifier;
      return { user, sealedSession: 'sealed' };
    },
    loadSealedSession: ({ sessionData }: { sessionData: string }) => ({
      authenticate: async () =>
        refresh && sessionData === 'sealed'
          ? { authenticated: false, reason: 'invalid_jwt' }
          : { authenticated: true, user },
      refresh: async () => ({ authenticated: true, sealedSession: 'updated' }),
      getLogoutUrl: async () => 'https://api.workos.com/user_management/sessions/logout',
    }),
  });
  const app = await buildApp({ db, workos: config, appUrl: 'https://example.org', setupToken: 'local' });
  try {
    const post = (url: string, payload: object, cookie = '') =>
      app.inject({ method: 'POST', url, headers: { 'x-crm': '1', cookie }, payload });
    for (const path of ['setup', 'login', 'password', 'link/accept'])
      assert.equal((await post('/api/' + path, {})).statusCode, 403);
    assert.equal((await post('/auth/start', { to: '//elsewhere.org' })).statusCode, 400);
    const start = await post('/auth/start', { to: '/crm' });
    const url = new URL(start.json().url);
    assert.equal(url.searchParams.get('code_challenge_method'), 'S256');
    assert.equal(url.searchParams.get('redirect_uri'), 'https://example.org/auth/callback');
    const flow = start.headers['set-cookie']!.toString().split(';')[0];
    const callback = (state: string) =>
      app.inject({
        url: '/auth/callback?code=test&state=' + encodeURIComponent(state),
        headers: { cookie: flow },
      });
    assert.equal((await callback('wrong')).statusCode, 400);
    const state = url.searchParams.get('state')!;
    user.emailVerified = false;
    assert.equal((await callback(state)).statusCode, 403);
    user.emailVerified = true;
    const registration = await post('/auth/start', { screenHint: 'sign-up' });
    const signup = new URL(registration.json().url);
    assert.equal(signup.searchParams.get('screen_hint'), 'sign-up');
    user.email = 'other@example.org';
    user.id = 'user_other';
    const created = await app.inject({
      url: '/auth/callback?code=test&state=' + encodeURIComponent(signup.searchParams.get('state')!),
      headers: { cookie: registration.headers['set-cookie']!.toString().split(';')[0] },
    });
    assert.equal(created.statusCode, 302, created.body);
    assert.equal(created.headers.location, '/#authenticated');
    const otherCookie = '__Host-authkit=' + created.cookies.find((c) => c.name === '__Host-authkit')!.value;
    const get = (url: string) => app.inject({ url, headers: { cookie: otherCookie } });
    const other = (await get('/api/me')).json();
    assert.equal(other.user.studio, false);
    assert.deepEqual(other.workspaces, []);
    assert.equal((await post('/api/workspaces', {}, otherCookie)).statusCode, 403);
    const built = await post('/api/apps', { template: 'studio' }, otherCookie);
    assert.equal(built.statusCode, 200, built.body);
    const privateUrl = '/api/apps/' + built.json().id;
    assert.equal((await get(privateUrl)).statusCode, 200);
    user.id = 'user_a';
    user.email = config.owner;
    const signed = await callback(state);
    assert.equal(signed.statusCode, 302, signed.body);
    assert.equal(signed.headers.location, '/crm');
    assert.ok(verifier.length >= 43);
    const auth = signed.cookies.find((c) => c.name === '__Host-authkit')!;
    assert.ok(auth.httpOnly && auth.secure);
    const cookie = auth.name + '=' + auth.value;
    const me = () => app.inject({ url: '/api/me', headers: { cookie } });
    assert.equal((await me()).json().user.studio, true);
    assert.deepEqual((await get('/api/apps')).json(), []);
    assert.equal((await get(privateUrl)).statusCode, 404);
    assert.equal(
      (
        await post(
          privateUrl + '/records',
          { action: 'save', revision: 1, entity: 'clients', cells: { name: 'Test' } },
          cookie,
        )
      ).statusCode,
      404,
    );
    refresh = true;
    assert.equal((await me()).cookies[0].value, 'updated');
    user.id = 'user_b';
    assert.equal((await callback(state)).statusCode, 403);
    assert.equal((await me()).statusCode, 401);
    const out = await post('/api/logout', {}, cookie);
    assert.match(out.json().url, /workos.com/);
    assert.equal(out.cookies[0].value, '');
  } finally {
    await app.close();
    await db.close();
  }
});
