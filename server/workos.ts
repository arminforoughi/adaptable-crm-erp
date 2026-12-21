import { WorkOS } from '@workos-inc/node';
import type { FastifyInstance, FastifyRequest, FastifyReply } from 'fastify';
import { z } from 'zod';
import { Fail, findLink, newId } from './auth.ts';
import type { Db, Row } from './db.ts';

type AuthKit = Pick<
  WorkOS['userManagement'],
  'getAuthorizationUrlWithPKCE' | 'authenticateWithCode' | 'loadSealedSession'
>;
export interface WorkOSConfig {
  kit: AuthKit;
  clientId: string;
  cookiePassword: string;
  owner: string;
}

export function workosConfig(env: NodeJS.ProcessEnv): WorkOSConfig | undefined {
  const {
    WORKOS_API_KEY: key,
    WORKOS_CLIENT_ID: clientId,
    WORKOS_COOKIE_PASSWORD: cookiePassword,
    WORKOS_OWNER_EMAIL: owner,
  } = env;
  if (!key && !clientId && !cookiePassword && !owner) return;
  if (
    !key ||
    !clientId ||
    !cookiePassword ||
    cookiePassword.length < 32 ||
    !owner ||
    !z.email().safeParse(owner).success
  )
    throw Error(
      'Configure WORKOS_API_KEY, WORKOS_CLIENT_ID, WORKOS_OWNER_EMAIL and a WORKOS_COOKIE_PASSWORD of at least 32 characters.',
    );
  return {
    kit: new WorkOS(key, { clientId }).userManagement,
    clientId,
    cookiePassword,
    owner: owner.toLowerCase(),
  };
}

const destination = z.string().regex(/^\/(?:crm|profile|(?:app|builder)\/[a-f0-9-]{36})?$/);
const login = z.object({
  to: destination.default('/'),
  screenHint: z.enum(['sign-in', 'sign-up']).optional(),
  invite: z
    .string()
    .regex(/^[\w-]{1,100}$/)
    .optional(),
});
const flow = login.extend({ state: z.string().min(1), codeVerifier: z.string().min(1) });
export function registerWorkOS(app: FastifyInstance, db: Db, origin: string, config: WorkOSConfig) {
  const { kit, clientId, owner, cookiePassword } = config;
  const secure = origin.startsWith('https:');
  const options = { path: '/', secure, httpOnly: true, sameSite: 'lax' as const };
  const session = secure ? '__Host-authkit' : 'authkit',
    pending = session + '-flow';
  const sessions = new WeakMap<FastifyRequest, Row>();
  const load = (sessionData: string) => kit.loadSealedSession({ sessionData, cookiePassword });
  app.addHook('preHandler', async (req, rep) => {
    const route = req.routeOptions.url || '';
    if (!route.startsWith('/api/')) return;
    if (
      ['/api/setup', '/api/password', '/api/login', '/api/link/accept', '/api/users/:id/reset-link'].includes(
        route,
      )
    )
      throw new Fail(403, 'Sign in and manage passwords with WorkOS.');
    const data = req.cookies[session];
    if (!data || route === '/api/logout' || route === '/api/ai') return;
    const current = load(data);
    let auth = await current.authenticate();
    if (!auth.authenticated && auth.reason === 'invalid_jwt') {
      const refreshed = await current.refresh();
      if (!refreshed.authenticated) {
        if (refreshed.retryable) throw new Fail(503, 'Sign-in service unavailable. Try again.');
        return;
      }
      if (!refreshed.sealedSession) return;
      rep.setCookie(session, refreshed.sealedSession, options);
      auth = await load(refreshed.sealedSession).authenticate();
    }
    if (!auth.authenticated || !auth.user.emailVerified) return;
    const [user] = await db.q('select id,email,name,studio from users where workos_id=$1 and email=$2', [
      auth.user.id,
      auth.user.email.toLowerCase(),
    ]);
    if (user && (!user.studio || user.email === owner)) sessions.set(req, user);
  });
  app.post('/auth/start', async (req, rep) => {
    const input = login.parse(req.body);
    const { url, state, codeVerifier } = await kit.getAuthorizationUrlWithPKCE({
      provider: 'authkit',
      screenHint: input.screenHint,
      clientId,
      redirectUri: origin + '/auth/callback',
    });
    rep.setCookie(pending, JSON.stringify({ ...input, state, codeVerifier }), { ...options, maxAge: 600 });
    return { url };
  });
  app.get('/auth/callback', async (req, rep) => {
    rep.clearCookie(pending, options);
    const result = z.object({ state: z.string(), code: z.string().min(1) }).safeParse(req.query);
    let raw: unknown;
    try {
      raw = JSON.parse(req.cookies[pending] || 'null');
    } catch {}
    const parsed = flow.safeParse(raw);
    if (!parsed.success || !result.success || parsed.data.state !== result.data.state)
      throw new Fail(400, 'Sign-in expired. Return to the app and try again.');
    const { invite, to, codeVerifier } = parsed.data;
    const { user, sealedSession } = await kit
      .authenticateWithCode({
        clientId,
        code: result.data.code,
        codeVerifier,
        session: { sealSession: true, cookiePassword },
      })
      .catch(() => {
        throw new Fail(401, 'Sign-in failed. Try again.');
      });
    await establish(rep,{user,sealedSession},invite)
    return rep.redirect(invite ? '/crm' : to==='/' ? '/#authenticated' : to);
  });
  async function establish(rep: FastifyReply, {user,sealedSession}:Pick<Awaited<ReturnType<AuthKit['authenticateWithCode']>>,'user'|'sealedSession'>,invite?:string){
    if (!user.emailVerified || !sealedSession) throw new Fail(403, 'Verify your email before signing in.');
    const email = user.email.toLowerCase(),
      studio = email === owner;
    await db.tx(async (q) => {
      const link = invite ? await findLink(q, invite) : null;
      if (link && (link.kind !== 'invite' || link.email !== email))
        throw new Fail(403, 'Sign in with the invited email.');
      const [existing] = await q('select id,studio,workos_id from users where email=$1 for update', [email]);
      if (existing?.workos_id && existing.workos_id !== user.id)
        throw new Fail(403, 'This email is linked to another identity.');
      if (existing?.studio && !studio) throw new Fail(403, 'Owner email mismatch.');
      const uid = existing?.id ?? newId();
      if (existing) await q('update users set workos_id=$1, studio=$2 where id=$3', [user.id, studio, uid]);
      else
        await q('insert into users(id,email,name,password_hash,studio,workos_id) values($1,$2,$3,$4,$5,$6)', [
          uid,
          email,
          [user.firstName, user.lastName].filter(Boolean).join(' ') || email,
          'workos-only',
          studio,
          user.id,
        ]);
      if (link) {
        if (!(await q('delete from links where token_hash=$1 returning id', [link.token_hash])).length)
          throw new Fail(410, 'Invitation already used.');
        await q(
          'insert into members values ($1,$2,$3,$4) on conflict (tenant_id,user_id) do update set role_id=excluded.role_id,admin=excluded.admin',
          [link.tenant_id, uid, link.role_id, link.admin],
        );
      }
    });
    rep.setCookie(session, sealedSession, options);
  }
  return {
    user: (req: FastifyRequest) => sessions.get(req),
    logout: async (req: FastifyRequest, rep: import('fastify').FastifyReply) => {
      rep.clearCookie(session, options);
      const data = req.cookies[session];
      return {
        url: data
          ? await load(data)
              .getLogoutUrl({ returnTo: origin + '/' })
              .catch(() => '/')
          : '/',
      };
    },
  };
}
