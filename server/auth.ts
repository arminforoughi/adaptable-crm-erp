import { scrypt, randomBytes, timingSafeEqual, createHash, randomUUID } from 'node:crypto';
import type { Db, Q, Row } from './db.ts';

export class Fail extends Error {
  status: number;
  constructor(status: number, message: string) { super(message); this.status = status; }
}
export const token = () => randomBytes(32).toString('base64url');
export const sha = (t: string) => createHash('sha256').update(t).digest('hex');
export const newId = () => randomUUID();

const N = 2 ** 15, R = 8, P = 3;
const derive = (pw: string, salt: Buffer, n: number, r: number, p: number) => new Promise<Buffer>((ok, no) =>
  scrypt(pw.normalize('NFKC'), salt, 32, { N: n, r, p, maxmem: 256 * n * r }, (e, k) => e ? no(e) : ok(k)));
export async function hashPassword(pw: string) {
  const salt = randomBytes(16);
  return ['scrypt', N, R, P, salt.toString('base64'), (await derive(pw, salt, N, R, P)).toString('base64')].join('$');
}
export async function checkPassword(pw: string, stored: string) {
  const [, n, r, p, salt, key] = stored.split('$');
  const want = Buffer.from(key, 'base64');
  return timingSafeEqual(want, await derive(pw, Buffer.from(salt, 'base64'), +n, +r, +p));
}
let decoy: Promise<string> | undefined;   // checked when the email is unknown, so both cases take the same time

/** Counts failures per key in memory; enough for one server process. */
export class Limiter {
  private hits = new Map<string, { n: number; until: number }>();
  private windowMs: number;
  constructor(windowMs = 15 * 60_000) { this.windowMs = windowMs; }
  check(key: string, max: number) {
    const h = this.hits.get(key);
    if (h && h.until > Date.now() && h.n >= max) throw new Fail(429, 'Too many attempts. Wait 15 minutes and try again.');
  }
  fail(key: string) {
    const now = Date.now(), h = this.hits.get(key);
    if (this.hits.size > 10_000) for (const [k, v] of this.hits) if (v.until <= now) this.hits.delete(k);
    if (h && h.until > now) h.n++; else this.hits.set(key, { n: 1, until: now + this.windowMs });
  }
  clear(key: string) { this.hits.delete(key); }
}

export async function verifyLogin(q: Q, lim: Limiter, ip: string, email: string, pw: string): Promise<Row> {
  // Counted before the slow check, so many guesses sent at once cannot slip past the limit.
  const a = 'a:' + ip + ':' + email, b = 'b:' + ip, c = 'c:' + email;
  lim.check(a, 10); lim.check(b, 50); lim.check(c, 100);
  lim.fail(a); lim.fail(b); lim.fail(c);
  const [u] = await q('select * from users where email = $1', [email]);
  const ok = await checkPassword(pw, u?.password_hash.startsWith('scrypt$') ? u.password_hash : await (decoy ??= hashPassword(token())));
  if (!u || !ok) throw new Fail(401, 'That email and password do not match.');
  lim.clear(a);
  return u;
}

export const SESSION_DAYS = 30;
export async function newSession(q: Q, userId: string) {
  const t = token();
  await q('delete from sessions where expires_at < now()');
  await q(`insert into sessions values ($1, $2, now() + interval '${SESSION_DAYS} days')`, [sha(t), userId]);
  return t;
}
export async function sessionUser(q: Q, t?: string): Promise<Row | undefined> {
  if (!t) return;
  return (await q('select u.* from sessions s join users u on u.id = s.user_id where s.token_hash = $1 and s.expires_at > now()', [sha(t)]))[0];
}

export async function newLink(q: Q, l: { kind: 'invite' | 'reset'; email: string; tenant?: string; role?: string; admin?: boolean }) {
  const t = token(), id = newId();
  await q(`delete from links where expires_at < now() or (kind = $1 and email = $2 and tenant_id is not distinct from $3)`, [l.kind, l.email, l.tenant ?? null]);
  await q(`insert into links (token_hash, id, kind, email, tenant_id, role_id, admin, expires_at) values ($1, $2, $3, $4, $5, $6, $7, now() + $8::interval)`,
    [sha(t), id, l.kind, l.email, l.tenant ?? null, l.role ?? null, l.admin ?? false, l.kind === 'reset' ? '1 day' : '7 days']);
  return t;
}
export const findLink = async (q: Q, t: string): Promise<Row> => {
  const [l] = await q(`select l.*, t.cfg->>'name' as workspace, u.id as user_id from links l left join tenants t on t.id = l.tenant_id left join users u on u.email = l.email
    where l.token_hash = $1 and l.expires_at > now() and (l.kind = 'reset' or t.archived_at is null)`, [sha(t)]);
  if (!l) throw new Fail(410, 'This link has expired or was already used. Ask for a new one.');
  return l;
};
export const needsSetup = async (db: Db) => !(await db.q('select 1 from users limit 1')).length;
