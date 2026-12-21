import { URL } from 'node:url';
import { registerWorkOS, type WorkOSConfig } from './workos.ts';
import { builder } from './builder.ts';
import { readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import type { FastifyInstance,FastifyReply,FastifyRequest } from 'fastify';

import { z, ZodError } from 'zod';
import type { Db, Row } from './db.ts';
import { Fail, Limiter, SESSION_DAYS, checkPassword, findLink, hashPassword, needsSetup, newId, newLink, newSession, sessionUser, sha, verifyLogin } from './auth.ts';
import { Cfg, Import, Sync, day, email, id, password } from './schema.ts';
import * as ws from './workspace.ts';
import { change, invent, type Nexus } from './nexus.ts';

export interface Options { assets?:Record<string,string>; workos?: WorkOSConfig; db: Db; appUrl: string; setupToken: string; proxies?: number; log?: boolean; nexus?: Nexus; publicDemo?: boolean; }


export async function registerRoutes(app:FastifyInstance,{ assets, workos, db, appUrl, setupToken, nexus = {}, publicDemo = false }: Options) {
  const secure = appUrl.startsWith('https://'), NAME = secure ? '__Host-crm' : 'crm', lim = new Limiter();
  /* Pages */
  const textFile = (name:string) => assets ? assets[name] : readFile(new URL('../'+name,import.meta.url),'utf8');
  const html = await textFile('index.html'), live = await textFile('web/live.js'), home = await textFile('web/builder.html');
  const at = html.lastIndexOf('<script>');
  if (at < 0) throw new Error('index.html has no main script');
  const appHtml = html.slice(0, at) + '<script src="/live.js"></script>\n' + html.slice(at);
  const hashes = [...(html+'\n'+home).matchAll(/<script(?:\s[^>]*)?>([\s\S]*?)<\/script>/g)].map(m => `'sha256-${createHash('sha256').update(m[1]).digest('base64')}'`).join(' ');
  const csp = `default-src 'none'; script-src 'self' ${hashes}; worker-src 'self' blob:; style-src 'unsafe-inline' https://fonts.googleapis.com; font-src https://fonts.gstatic.com; img-src 'self' data: blob:; connect-src 'self'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'`;
  app.addHook('onRequest', async (req, rep) => {
    // Preserve the HTML and CSP at the edge; do not inject third-party analytics.
    rep.headers({ 'content-security-policy': csp, 'x-content-type-options': 'nosniff', 'referrer-policy': 'no-referrer', 'cache-control': 'no-store, no-transform', ...(secure ? { 'strict-transport-security': 'max-age=31536000' } : {}) });
    const route=req.routeOptions.url||'';
    if(['/login','/profile','/builder/:id','/app/:id','/crm','/demo','/health'].includes(route)||route.startsWith('/api/')||route.startsWith('/auth/'))rep.header('x-robots-tag','noindex, nofollow');
    // Other sites cannot add this header without permission, which stops them from submitting requests as a signed-in person.
    if (req.method !== 'GET' && req.method !== 'HEAD' && req.headers['x-crm'] !== '1') throw new Fail(403, 'Request refused.');
  });
  const background = assets ? Buffer.from(assets['web/hills.jpg'],'base64') : await readFile(new URL('../web/hills.jpg', import.meta.url));
  app.get('/hills.jpg', (_req, rep) => rep.type('image/jpeg').header('cache-control', 'public, max-age=86400').send(background));
  for (let i=1;i<=10;i++) {
    const name=`hero-${String(i).padStart(2,'0')}.svg`, artwork=await textFile('web/art/'+name);
    app.get('/art/'+name, (_req,rep)=>rep.type('image/svg+xml').header('cache-control','public, max-age=86400').send(artwork));
  }
  const sharingImage = assets ? Buffer.from(assets['web/og.jpg'],'base64') : await readFile(new URL('../web/og.jpg', import.meta.url));
  app.get('/og.jpg', (_req, rep) => rep.type('image/jpeg').header('cache-control', 'public, max-age=86400').send(sharingImage));
  const icon = await textFile('web/tellbase-icon.svg');
  app.get('/tellbase-icon.svg', (_req, rep) => rep.type('image/svg+xml').header('cache-control', 'public, max-age=86400').send(icon));
  const script = await textFile('web/builder.js');
  app.get('/', (_q,r) => r.type('text/html; charset=utf-8').send(home));
  const privatePage = home.replace('<script src="/builder.js">','<script src="/experience.js"></script><script src="/builder.js">').replace('name="robots" content="index, follow"','name="robots" content="noindex, nofollow"');
  for (const route of ['/login', '/profile', '/builder/:id', '/app/:id']) app.get(route, (_q,r) => r.type('text/html; charset=utf-8').send(privatePage));
  app.get('/robots.txt', (_q,r) => r.type('text/plain; charset=utf-8').header('cache-control','public, max-age=3600').send('User-agent: *\nAllow: /\nDisallow: /api/\nDisallow: /auth/\nDisallow: /builder/\nDisallow: /app/\nDisallow: /login\nDisallow: /profile\nDisallow: /crm\nDisallow: /demo\nDisallow: /health\nSitemap: https://tellbase.app/sitemap.xml\n'));
  app.get('/sitemap.xml', (_q,r) => r.type('application/xml; charset=utf-8').header('cache-control','public, max-age=3600').send('<?xml version="1.0" encoding="UTF-8"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"><url><loc>https://tellbase.app/</loc></url></urlset>'));
  app.get('/builder.js', (_q,r) => r.type('text/javascript; charset=utf-8').send(script));
  for (const name of ['experience.js', 'documents.bundle.js', 'pdf.worker.mjs']) {
    const code = await textFile('web/' + name);
    app.get('/' + name, (_q,r) => r.type('text/javascript; charset=utf-8').send(code));
  }
  app.get('/crm', (_q, r) => r.type('text/html; charset=utf-8').send(appHtml));
  app.get('/demo', (_q, r) => r.type('text/html; charset=utf-8').send(html));
  app.get('/live.js', (_q, r) => r.type('text/javascript; charset=utf-8').send(live));
  app.get('/health', async () => { await db.q('select 1'); return { ok: true }; });

  app.setErrorHandler((e: any, _req, rep) => {
    if (_req.routeOptions.url === '/auth/callback' && _req.headers.accept?.includes('text/html')) {
      const message = e instanceof Fail ? e.message : 'Please return to the app and try again.';
      const safe = message.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
      return rep.code(e instanceof Fail ? e.status : 500).type('text/html; charset=utf-8').send(
        `<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><title>Sign in · Tellbase</title>
        <main style="max-width:26rem;margin:15vh auto;padding:24px;font:16px system-ui;color:#162c3a">
        <h1>Sign-in incomplete</h1><p>${safe}</p><a href="/">Return to Tellbase</a></main>`);
    }
    if (e instanceof Fail) return rep.code(e.status).send({ error: e.message });
    if (e instanceof ZodError) return rep.code(400).send({ error: `${e.issues[0].message} (${e.issues[0].path.join('.') || 'request'})` });
    if (e.code === '23503') return rep.code(409).send({ error: 'This refers to a record that no longer exists. Reload and try again.' });
    if (e.code === '23505') return rep.code(409).send({ error: 'That already exists. Reload and try again.' });
    if (e.statusCode && e.statusCode < 500) return rep.code(e.statusCode).send({ error: e.message });
    console.error(e);
    return rep.code(500).send({ error: 'Something went wrong on the server. Your last change was not saved.' });
  });

  /* Signing in */
  const auth = workos && registerWorkOS(app, db, appUrl, workos);
  const currentUser = (req: FastifyRequest) => auth ? auth.user(req) : sessionUser(db.q, req.cookies[NAME]);
  const signIn = (rep: FastifyReply, t: string) => rep.setCookie(NAME, t, { path: '/', httpOnly: true, sameSite: 'lax', secure, maxAge: SESSION_DAYS * 86400 });
  const me = async (req: FastifyRequest) => { const u = await currentUser(req); if (!u) throw new Fail(401, 'Please sign in.'); return u; };
  const studio = async (req: FastifyRequest) => { const u = await me(req); if (!u.studio) throw new Fail(403, 'Only the studio owner can do that.'); return u; };
  // Every verified AuthKit account gets a private builder. CRM privileges stay separate.
  builder(app, db, auth ? me : studio, nexus, lim, assets);
  const profile = async (u: Row) => ({
    workos: !!auth, user: { id: u.id, name: u.name, email: u.email, studio: u.studio },
    workspaces: await db.q(`select t.id, t.cfg->>'name' as name, t.cfg->'th'->>'ac' as ac from tenants t where t.archived_at is null and
      ($2 or exists (select 1 from members m where m.tenant_id = t.id and m.user_id = $1)) order by t.created_at, t.id`, [u.id, u.studio]),
  });
  const name = z.string().trim().min(1, 'Enter your name').max(100);

  app.get('/api/me', async (req, rep) => {
    const u = await currentUser(req);
    return u ? profile(u) : rep.code(401).send({ error: 'Please sign in.', workos: !!auth, setup: !auth && await needsSetup(db) });
  });
  app.post('/api/setup', async (req, rep) => {
    const b = z.object({ token: z.string(), name, email, password }).parse(req.body);
    lim.check('setup', 20);
    if (sha(b.token) !== sha(setupToken)) { lim.fail('setup'); throw new Fail(403, 'This setup link is not valid. Use the one the server printed when it started.'); }
    const hash = await hashPassword(b.password), uid = newId();
    const t = await db.tx(async q => {
      await q('lock table users in exclusive mode');
      if ((await q('select 1 from users limit 1')).length) throw new Fail(409, 'This has already been set up. Sign in instead.');
      await q('insert into users (id, email, name, password_hash, studio) values ($1, $2, $3, $4, true)', [uid, b.email, b.name, hash]);
      return newSession(q, uid);
    });
    signIn(rep, t);
    return { ok: true };
  });
  app.post('/api/login', async (req, rep) => {
    const b = z.object({ email, password: z.string().max(200) }).parse(req.body);
    signIn(rep, await newSession(db.q, (await verifyLogin(db.q, lim, req.ip, b.email, b.password)).id));
    return { ok: true };
  });
  app.post('/api/logout', async (req, rep) => {
    if (auth) return auth.logout(req, rep);
    if (req.cookies[NAME]) await db.q('delete from sessions where token_hash = $1', [sha(req.cookies[NAME]!)]);
    rep.clearCookie(NAME, { path: '/', secure });
    return { ok: true };
  });
  app.post('/api/password', async (req, rep) => {
    const u = await me(req), b = z.object({ current: z.string().max(200), next: password }).parse(req.body), k = 'p:' + u.id;
    lim.check(k, 10); lim.fail(k);
    if (!await checkPassword(b.current, u.password_hash)) throw new Fail(403, 'The current password is not right.');
    lim.clear(k);
    const hash = await hashPassword(b.next);
    signIn(rep, await db.tx(async q => {   // signs out every other device
      await q('update users set password_hash = $2 where id = $1', [u.id, hash]);
      await q('delete from sessions where user_id = $1', [u.id]);
      return newSession(q, u.id);
    }));
    return { ok: true };
  });

  /* Invitation and reset links */
  app.post('/api/link/info', async req => {
    const l = await findLink(db.q, z.object({ token: z.string().max(100) }).parse(req.body).token);
    return { workos: !!auth, kind: l.kind, email: l.email, workspace: l.workspace, hasAccount: !!l.user_id };
  });
  app.post('/api/link/accept', async (req, rep) => {
    const b = z.object({ token: z.string().max(100), name: z.string().optional(), password: z.string().max(200) }).parse(req.body);
    const l = await findLink(db.q, b.token);
    let uid = l.user_id as string | null, hash = '', who = '';
    if (l.kind === 'invite' && uid) await verifyLogin(db.q, lim, req.ip, l.email, b.password);   // an existing person proves it is them
    else { if (l.kind === 'invite') who = name.parse(b.name ?? ''); hash = await hashPassword(password.parse(b.password)); }
    const t = await db.tx(async q => {
      if (!(await q('delete from links where token_hash = $1 returning id', [l.token_hash])).length) throw new Fail(410, 'This link was already used.');
      if (l.kind === 'reset') {
        if (!uid) throw new Fail(410, 'This account no longer exists.');
        await q('update users set password_hash = $2 where id = $1', [uid, hash]);
        await q('delete from sessions where user_id = $1', [uid]);
      } else {
        if (!uid) { uid = newId(); await q('insert into users (id, email, name, password_hash) values ($1, $2, $3, $4)', [uid, l.email, who, hash]); }
        await q('insert into members values ($1, $2, $3, $4) on conflict (tenant_id, user_id) do update set role_id = excluded.role_id, admin = excluded.admin', [l.tenant_id, uid, l.role_id, l.admin]);
      }
      return newSession(q, uid!);
    });
    signIn(rep, t);
    return { ok: true, workspace: l.tenant_id };
  });

  /* Workspaces */
  const wid = (req: FastifyRequest) => id.parse((req.params as Row).id);
  const today = day.refine(d => Math.abs(Date.parse(d) - Date.now()) < 3 * 864e5, 'Check the date on your computer');
  app.get('/api/w/:id', async req => { const u = await me(req); return db.tx(async q => { await q('set transaction isolation level repeatable read'); return ws.state(q, u, wid(req)); }); });
  app.get('/api/w/:id/rev', async req => { const u = await me(req), t = wid(req); await ws.access(db.q, u, t); return { rev: Number((await db.q('select rev from tenants where id = $1', [t]))[0].rev) }; });
  app.post('/api/w/:id/sync', async req => { const u = await me(req), b = Sync.extend({ today }).parse(req.body); return db.tx(q => ws.sync(q, u, wid(req), b)); });
  app.post('/api/w/:id/act/:name', async req => {
    const u = await me(req), n = (req.params as Row).name;
    if (!Object.hasOwn(ws.ACTS, n)) throw new Fail(404, 'Unknown action.');
    const b = z.object({ id, today, newId: id.optional(), qty: z.number().min(-1e9).max(1e9).optional(), text: z.string().max(2000).optional() })
      .refine(x => x.newId || !['order', 'invoice'].includes(n), 'newId is missing').parse(req.body);
    return db.tx(q => ws.act(q, u, wid(req), n, b));
  });
  app.post('/api/workspaces', async req => {
    const u = await studio(req), b = z.object({ cfg: Cfg, data: Import }).parse(req.body);
    return { id: await db.tx(q => ws.create(q, u, b.cfg, b.data)) };
  });
  app.post('/api/w/:id/archive', async req => {
    const u = await studio(req), t = wid(req);
    await db.q('update tenants set archived_at = now() where id = $1', [t]);
    await db.q(`insert into audit (tenant_id, user_id, action) values ($1, $2, 'workspace archived')`, [t, u.id]);
    return { ok: true };
  });

  /* Describing a business in plain words. Nothing is saved here: the page applies the answer through the usual, checked routes. */
  let spent = { day: '', n: 0 };
  app.get('/api/ai', async () => ({ ready: !!nexus.key, model: nexus.model || 'auto', demo: !!nexus.key && publicDemo }));
  app.post('/api/describe', async req => {
    const b = z.object({ text: z.string().trim().min(3, 'Write a few words first').max(1500), cfg: Cfg.optional() }).parse(req.body);
    const u = await currentUser(req), k = 'ai:' + (u?.id ?? req.ip);
    if (!u && !publicDemo) throw new Fail(401, 'Please sign in.');
    if (u && !u.studio && (!b.cfg || !(await db.q('select 1 from members where user_id = $1 and admin limit 1', [u.id])).length)) throw new Fail(403, 'Only an administrator can do that.');
    lim.check(k, u ? 40 : 8); lim.fail(k);
    if (!u) {   // strangers on the public demo share a daily allowance, so they cannot run up the bill
      const d = new Date().toISOString().slice(0, 10); if (spent.day !== d) spent = { day: d, n: 0 };
      if (++spent.n > 200) throw new Fail(429, 'The public demo has reached its limit for today.');
    }
    const { out, by } = await (b.cfg ? change(nexus, b.text, b.cfg) : invent(nexus, b.text));
    return { ...out, by };
  });

  /* Team */
  const team = async (req: FastifyRequest) => { const u = await me(req), t = wid(req); ws.needAdmin(await ws.access(db.q, u, t)); return { u, t }; };
  app.get('/api/w/:id/team', async req => {
    const { u, t } = await team(req);
    return {
      members: await db.q('select u.id, u.name, u.email, m.role_id as role, m.admin from members m join users u on u.id = m.user_id where m.tenant_id = $1 order by u.name, u.id', [t]),
      invites: await db.q(`select id, email, role_id as role, admin from links where tenant_id = $1 and kind = 'invite' and expires_at > now() order by email`, [t]), studio: u.studio,
    };
  });
  const roleOf = (cfg: Cfg, r: string) => { if (!cfg.roles.some(x => x.id === r)) throw new Fail(409, 'That role was removed. Reload and try again.'); };
  app.post('/api/w/:id/invite', async req => {
    const { u, t } = await team(req), b = z.object({ email, role: id, admin: z.boolean() }).parse(req.body);
    return db.tx(async q => {
      const { a, t: row } = await ws.begin(q, u, t); ws.needAdmin(a); roleOf(row.cfg, b.role);
      if ((await q('select 1 from members m join users u on u.id = m.user_id where m.tenant_id = $1 and u.email = $2', [t, b.email])).length) throw new Fail(409, 'This person is already on the team.');
      return { link: `${appUrl}/#link=${await newLink(q, { kind: 'invite', email: b.email, tenant: t, role: b.role, admin: b.admin })}` };
    });
  });
  app.post('/api/w/:id/invite/:link/cancel', async req => { const { t } = await team(req); await db.q(`delete from links where id = $1 and tenant_id = $2`, [(req.params as Row).link, t]); return { ok: true }; });
  app.post('/api/w/:id/member/:user', async req => {
    const { u, t } = await team(req), b = z.object({ role: id, admin: z.boolean() }).parse(req.body);
    return db.tx(async q => { const { a, t: row } = await ws.begin(q, u, t); ws.needAdmin(a); roleOf(row.cfg, b.role); await q('update members set role_id = $3, admin = $4 where tenant_id = $1 and user_id = $2', [t, (req.params as Row).user, b.role, b.admin]); return { ok: true }; });
  });
  app.post('/api/w/:id/member/:user/remove', async req => {
    const { u, t } = await team(req);
    return db.tx(async q => { const { a } = await ws.begin(q, u, t); ws.needAdmin(a); await q('delete from members where tenant_id = $1 and user_id = $2', [t, (req.params as Row).user]); return { ok: true }; });
  });
  app.post('/api/users/:id/reset-link', async req => {
    await studio(req);
    const [x] = await db.q('select email from users where id = $1', [(req.params as Row).id]);
    if (!x) throw new Fail(404, 'That person no longer has an account.');
    return { link: `${appUrl}/#link=${await newLink(db.q, { kind: 'reset', email: x.email })}` };
  });

}
