import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { openDb, type Db, type Row } from '../server/db.ts';
import { buildApp } from '../server/app.ts';

// Uses an in-memory database, or an empty PostgreSQL database given in TEST_DATABASE_URL.
let db: Db, app: Awaited<ReturnType<typeof buildApp>>;
const PW = 'correct horse battery', today = new Date().toISOString().slice(0, 10);
before(async () => { db = await openDb({ url: process.env.TEST_DATABASE_URL }); app = await buildApp({ db, appUrl: 'http://localhost', setupToken: 'setup-token' }); });
after(async () => { await app.close(); await db.close(); });

class Person {
  jar = '';
  async call(method: 'GET' | 'POST', url: string, body?: unknown, headers: Row = { 'x-crm': '1' }) {
    const r = await app.inject({ method, url: '/api/' + url, headers: { ...headers, cookie: this.jar }, ...(body === undefined ? {} : { payload: body as object }) });
    const set = r.cookies.find(c => c.name === 'crm'); if (set) this.jar = `crm=${set.value}`;
    return { status: r.statusCode, body: r.json() as any, cookie: set };
  }
  async ok(method: 'GET' | 'POST', url: string, body?: unknown) { const r = await this.call(method, url, body); assert.equal(r.status, 200, `${url}: ${JSON.stringify(r.body)}`); return r.body; }
  async no(status: number, method: 'GET' | 'POST', url: string, body?: unknown) { const r = await this.call(method, url, body); assert.equal(r.status, status, `${url}: ${JSON.stringify(r.body)}`); return r.body.error as string; }
}
const cfg = (name: string, more: Row = {}) => ({
  name, loc: 'en-US', cur: 'USD', lineTotal: true, th: { ac: '#112233', nav: 'side', fill: 'brand', font: 'Figtree', r: 8, den: 'regular' }, dealView: 'board', sched: 'people',
  w: Object.fromEntries(['deal', 'contact', 'order', 'item', 'invoice', 'event'].map(k => [k, [k, k + 's']])), mods: ['home', 'deals', 'contacts', 'schedule', 'orders', 'stock', 'invoices'],
  roles: [{ id: 'all', n: 'All', hide: [] }, { id: 'sales', n: 'Sales', hide: ['stock', 'orders', 'invoices'] }, { id: 'ware', n: 'Warehouse', hide: ['deals', 'invoices', 'contacts'] }],
  people: ['Ann'], res: ['Van'], stages: [{ id: 's0', name: 'New', won: false }, { id: 's1', name: 'Won', won: true }], fields: [], home: [], ...more,
});
const data = () => ({
  contacts: [{ id: 'c1', name: 'Cora', org: '', city: 'Bath', phone: '555 0100', tag: '' }],
  items: [{ id: 'i1', name: 'Beans', min: 5, price: 10.5, sup: 'Roaster', inc: 4, moves: [{ d: today, q: 10, w: 'Opening' }] }],
  deals: [{ id: 'd1', title: 'Cafe', c: 'c1', value: 0, stage: 's0', owner: 'Ann', due: today, f: {}, lines: [{ i: 'i1', q: 6 }], log: [] }], orders: [], invs: [], events: [],
});
const put = (type: string, id: string, d: Row) => ({ op: 'put', type, id, data: d });
const sync = (ops: Row[], more: Row = {}) => ({ today, ops, ...more });
const owner = new Person(); let n = 0;
const space = async (c: Row = {}, d: Row = data()) => (await owner.ok('POST', 'workspaces', { cfg: cfg('W' + ++n, c), data: d })).id as string;
async function join(w: string, role: string, admin = false) {
  const p = new Person(), { link } = await owner.ok('POST', `w/${w}/invite`, { email: `p${++n}@example.com`, role, admin });
  await p.ok('POST', 'link/accept', { token: link.split('#link=')[1], name: 'P', password: PW }); return p;
}
const state = async (w: string, p = owner) => p.ok('GET', 'w/' + w);

test('setup works once, and only with the token', async () => {
  const b = { token: 'wrong', name: 'Owner', email: 'Owner@Example.com', password: PW };
  assert.equal((await owner.call('GET', 'me')).body.setup, true);
  await owner.no(403, 'POST', 'setup', b);
  await owner.no(400, 'POST', 'setup', { ...b, token: 'setup-token', password: 'short' });
  const r = await owner.call('POST', 'setup', { ...b, token: 'setup-token' });
  assert.equal(r.status, 200); assert.ok(r.cookie?.httpOnly); assert.equal(r.cookie?.sameSite, 'Lax');
  await new Person().no(409, 'POST', 'setup', { ...b, token: 'setup-token', email: 'other@example.com' });
  assert.equal((await owner.ok('GET', 'me')).user.email, 'owner@example.com');
});

test('sign-in, sign-out, password change and secrets at rest', async () => {
  const p = new Person();
  await p.no(401, 'POST', 'login', { email: 'owner@example.com', password: 'nope' });
  await p.no(401, 'POST', 'login', { email: 'nobody@example.com', password: PW });
  await p.ok('POST', 'login', { email: ' OWNER@example.com', password: PW });
  const other = new Person(); await other.ok('POST', 'login', { email: 'owner@example.com', password: PW });
  await p.no(403, 'POST', 'password', { current: 'nope', next: PW + '2' });
  await p.ok('POST', 'password', { current: PW, next: PW + '2' });
  await other.no(401, 'GET', 'me'); await p.ok('GET', 'me');
  await p.ok('POST', 'password', { current: PW + '2', next: PW });
  const old = p.jar; await p.ok('POST', 'logout', {}); p.jar = old; await p.no(401, 'GET', 'me');
  await owner.ok('POST', 'login', { email: 'owner@example.com', password: PW });
  const stored = JSON.stringify(await db.q('select * from users')) + JSON.stringify(await db.q('select * from sessions'));
  assert.ok(!stored.includes(PW)); assert.ok(!stored.includes(owner.jar.slice(4)));
});

test('repeated wrong passwords are blocked, also when sent at once', async () => {
  const rs = await Promise.all(Array.from({ length: 14 }, () => new Person().call('POST', 'login', { email: 'target@example.com', password: 'x' })));
  assert.equal(rs.filter(r => r.status === 401).length, 10); assert.equal(rs.filter(r => r.status === 429).length, 4);
});

test('behind one proxy, a visitor cannot fake their address, and cookies need https', async () => {
  const a = await buildApp({ db, appUrl: 'https://crm.example.com', setupToken: 'x', proxies: 1 });
  const go = (email: string, fake: number, password = 'x', real = '203.0.113.9') => a.inject({ method: 'POST', url: '/api/login', headers: { 'x-crm': '1', 'x-forwarded-for': `10.0.0.${fake}, ${real}` }, payload: { email, password } });
  const good = (await go('owner@example.com', 1, PW)).cookies[0] as any; assert.equal(good.name, '__Host-crm'); assert.equal(good.secure, true);
  const rs = await Promise.all(Array.from({ length: 12 }, (_, i) => go('proxied@example.com', i)));
  assert.equal(rs.filter(r => r.statusCode === 429).length, 2);
  assert.equal((await go('proxied@example.com', 1, 'x', '203.0.113.10')).statusCode, 401);   // another visitor is not blocked
  await a.close();
});

test('requests from other sites and unknown script sources are refused', async () => {
  assert.equal((await owner.call('POST', 'logout', {}, {})).status, 403);
  const r = await app.inject('/');
  assert.match(String(r.headers['content-security-policy']), /script-src 'self' 'sha256-/); assert.ok(!/script-src[^;]*unsafe/.test(String(r.headers['content-security-policy'])));
  assert.match(r.body, /builder[.]js/); assert.match((await app.inject('/crm')).body, /<script src="\/live.js">/); assert.ok(!(await app.inject('/demo')).body.includes('src="/live.js"'));
});

test('a person reaches only their own workspaces', async () => {
  const a = await space(), b = await space(), p = await join(a, 'all', true);
  assert.deepEqual((await p.ok('GET', 'me')).workspaces.map((w: Row) => w.id), [a]);
  for (const [m, u, body] of [['GET', `w/${b}`], ['GET', `w/${b}/rev`], ['GET', `w/${b}/team`], ['POST', `w/${b}/sync`, sync([])], ['POST', `w/${b}/act/complete`, { id: 'o', today }],
    ['POST', `w/${b}/invite`, { email: 'x@example.com', role: 'all', admin: true }], ['POST', `w/${b}/member/x/remove`, {}]] as [any, string, any][]) await p.no(404, m, u, body);
  await p.no(403, 'POST', 'workspaces', { cfg: cfg('X'), data: data() }); await p.no(403, 'POST', `w/${a}/archive`, {}); await p.no(403, 'POST', 'users/x/reset-link', {});
  await new Person().no(401, 'GET', `w/${a}`);
  // The same id in two workspaces stays two records, and a reference cannot cross over.
  await p.ok('POST', `w/${a}/sync`, sync([put('contacts', 'c1', { name: 'Changed' }), put('contacts', 'only-a', data().contacts[0] && { name: 'A', org: '', city: '', phone: '', tag: '' })]));
  assert.equal((await state(b)).data.contacts[0].name, 'Cora');
  await owner.no(409, 'POST', `w/${b}/sync`, sync([put('deals', 'd1', { c: 'only-a' })]));
});

test('roles limit what is sent and what can be changed', async () => {
  const w = await space(), s = await join(w, 'sales'), k = await join(w, 'ware');
  await owner.ok('POST', `w/${w}/act/order`, { id: 'd1', newId: 'o1', today }); await owner.ok('POST', `w/${w}/act/complete`, { id: 'o1', today }); await owner.ok('POST', `w/${w}/act/invoice`, { id: 'o1', newId: 'v1', today });
  const a = (await state(w, s)).data, b = (await state(w, k)).data;
  assert.equal(a.deals.length, 1); assert.equal(a.orders.length + a.invs.length, 0); assert.deepEqual([a.items[0].moves, a.items[0].sup], [[], '']);
  assert.equal(b.deals.length + b.invs.length, 0); assert.equal(b.items[0].moves.length, 2); assert.equal(b.contacts[0].phone, '');
  await s.no(403, 'POST', `w/${w}/sync`, sync([put('items', 'i1', { price: 1 })])); await s.no(403, 'POST', `w/${w}/act/adjust`, { id: 'i1', qty: 1, today }); await s.no(403, 'POST', `w/${w}/act/pay`, { id: 'v1', today });
  await k.no(403, 'POST', `w/${w}/sync`, sync([{ op: 'del', type: 'deals', id: 'd1' }])); await k.no(403, 'POST', `w/${w}/act/note`, { id: 'd1', text: 'x', today });
  const st = await state(w); for (const p of [s, k]) { await p.no(403, 'POST', `w/${w}/sync`, sync([], { cfg: st.cfg, cfgVersion: st.cfgVersion })); await p.no(403, 'GET', `w/${w}/team`); }
  await owner.ok('POST', `w/${w}/member/${(await s.ok('GET', 'me')).user.id}/remove`, {}); await s.no(404, 'GET', `w/${w}`);
});

test('a deal becomes an order, uses stock, and is invoiced and paid', async () => {
  const w = await space();
  await owner.ok('POST', `w/${w}/act/order`, { id: 'd1', newId: 'o1', today });
  assert.match(await owner.no(409, 'POST', `w/${w}/act/order`, { id: 'd1', newId: 'o2', today }), /already has/);
  await owner.no(409, 'POST', `w/${w}/act/invoice`, { id: 'o1', newId: 'v0', today });
  const done = await owner.ok('POST', `w/${w}/act/complete`, { id: 'o1', today });
  assert.equal(done.changed.items[0].moves.reduce((s: number, m: Row) => s + m.q, 0), 4); assert.equal(done.changed.orders[0].total, 63);
  await owner.ok('POST', `w/${w}/sync`, sync([put('items', 'i1', { price: 99 })]));   // a later price change leaves history alone
  const inv = (await owner.ok('POST', `w/${w}/act/invoice`, { id: 'o1', newId: 'v1', today })).changed.invs[0];
  assert.deepEqual([inv.total, inv.no, inv.paid], [63, 2001, false]);
  await owner.no(409, 'POST', `w/${w}/sync`, sync([put('orders', 'o1', { lines: [] })])); await owner.no(409, 'POST', `w/${w}/sync`, sync([{ op: 'del', type: 'orders', id: 'o1' }]));
  await owner.no(409, 'POST', `w/${w}/sync`, sync([{ op: 'del', type: 'items', id: 'i1' }]));
  await owner.ok('POST', `w/${w}/act/pay`, { id: 'v1', today }); await owner.no(409, 'POST', `w/${w}/sync`, sync([put('invs', 'v1', { total: 1 })])); await owner.no(409, 'POST', `w/${w}/sync`, sync([{ op: 'del', type: 'invs', id: 'v1' }]));
  const d = (await state(w)).data; assert.deepEqual([d.deals[0].stage, d.deals[0].order, d.orders[0].st, d.orders[0].lines[0].p, d.invs[0].paid], ['s1', 'o1', 'Invoiced', 10.5, true]);
});

test('stock cannot go below zero, and a refused step changes nothing', async () => {
  const w = await space(), before = await state(w);
  await owner.ok('POST', `w/${w}/sync`, sync([put('orders', 'big', { title: 'Big', c: null, total: 0, d: today, lines: [{ i: 'i1', q: 7 }, { i: 'i1', q: 7 }] })]));
  assert.match(await owner.no(409, 'POST', `w/${w}/act/complete`, { id: 'big', today }), /need 14, have 10/);
  await owner.no(409, 'POST', `w/${w}/act/adjust`, { id: 'i1', qty: -11, today });
  const s = await state(w); assert.equal(s.data.orders[0].st, 'Open'); assert.deepEqual(s.data.items, before.data.items);
  // One bad change in a batch undoes the whole batch.
  await owner.no(409, 'POST', `w/${w}/sync`, sync([put('contacts', 'c1', { name: 'Half' }), put('deals', 'd1', { stage: 'gone' })])); assert.equal((await state(w)).data.contacts[0].name, 'Cora');
  await owner.ok('POST', `w/${w}/act/receive`, { id: 'i1', today }); await owner.no(409, 'POST', `w/${w}/act/receive`, { id: 'i1', today });
});

test('simultaneous requests do not double up', async () => {
  const w = await space(), rs = (l: { status: number }[]) => l.filter(r => r.status === 200).length;
  assert.equal(rs(await Promise.all(Array.from({ length: 6 }, (_, i) => owner.call('POST', `w/${w}/act/order`, { id: 'd1', newId: 'x' + i, today })))), 1);
  const id = (await state(w)).data.orders[0].id;
  assert.equal(rs(await Promise.all(Array.from({ length: 6 }, () => owner.call('POST', `w/${w}/act/complete`, { id, today })))), 1);
  assert.equal(rs(await Promise.all(Array.from({ length: 6 }, (_, i) => owner.call('POST', `w/${w}/act/invoice`, { id, newId: 'v' + i, today })))), 1);
  await Promise.all(Array.from({ length: 8 }, (_, i) => owner.ok('POST', `w/${w}/sync`, sync([put('invs', 'n' + i, { title: 't', c: null, total: 1, due: today })]))));
  const d = (await state(w)).data; assert.equal(new Set(d.invs.map((v: Row) => v.no)).size, 9); assert.equal(d.items[0].moves.reduce((s: number, m: Row) => s + m.q, 0), 4);
});

test('deleting can be undone, and deleting an invoice reopens its order', async () => {
  const w = await space();
  await owner.ok('POST', `w/${w}/sync`, sync([{ op: 'del', type: 'deals', id: 'd1' }])); assert.equal((await state(w)).data.deals.length, 0);
  await owner.ok('POST', `w/${w}/sync`, sync([put('deals', 'd1', { title: 'Back' })])); assert.equal((await state(w)).data.deals[0].lines.length, 1);
  await owner.ok('POST', `w/${w}/act/order`, { id: 'd1', newId: 'o1', today }); await owner.ok('POST', `w/${w}/act/complete`, { id: 'o1', today }); await owner.ok('POST', `w/${w}/act/invoice`, { id: 'o1', newId: 'v1', today });
  assert.equal((await owner.ok('POST', `w/${w}/sync`, sync([{ op: 'del', type: 'invs', id: 'v1' }]))).changed.orders[0].st, 'Fulfilled');
  assert.equal((await owner.ok('POST', `w/${w}/sync`, sync([put('invs', 'v1', {})]))).changed.orders[0].st, 'Invoiced');
});

test('setup changes are checked', async () => {
  const w = await space(), s = await state(w); await join(w, 'sales');
  const send = (c: Row, v = s.cfgVersion) => sync([], { cfg: { ...s.cfg, ...c }, cfgVersion: v });
  assert.match(await owner.no(409, 'POST', `w/${w}/sync`, send({ roles: [s.cfg.roles[0]] })), /still in use/);
  await owner.no(400, 'POST', `w/${w}/sync`, send({ th: { ...s.cfg.th, ac: '"><script>' } })); await owner.no(400, 'POST', `w/${w}/sync`, send({ stages: [{ id: '"x', name: '', won: false }, s.cfg.stages[1]] }));
  await owner.ok('POST', `w/${w}/sync`, send({ stages: [{ id: 'n', name: 'N', won: true }, s.cfg.stages[1]] }));
  const t = await state(w); assert.equal(t.data.deals[0].stage, 'n'); assert.deepEqual(t.cfg.stages.map((x: Row) => x.won), [false, true]);
  await owner.no(409, 'POST', `w/${w}/sync`, send({ name: 'Old copy' }));
});

test('protected values and odd input are refused', async () => {
  const w = await space();
  for (const [t, id, d] of [['items', 'i1', { moves: [] }], ['deals', 'd1', { order: 'x' }], ['deals', 'd1', { f: { '"><b': 1 } }], ['contacts', '<b>', { name: 'x' }], ['deals', 'd1', { due: '2026-02-31' }], ['items', 'i1', { price: -1 }], ['contacts', 'new', { name: 'Only a name' }]] as [string, string, Row][])
    await owner.no(400, 'POST', `w/${w}/sync`, sync([put(t, id, d)]));
  await owner.no(404, 'POST', `w/${w}/act/constructor`, { id: 'd1', today });
  await owner.ok('POST', `w/${w}/sync`, sync([put('contacts', 'c1', { name: `'); drop table users; --` })])); await owner.ok('GET', 'me');
});

test('links work once; an existing person must use their own password', async () => {
  const a = await space(), b = await space(), p = await join(a, 'all'), mail = (await p.ok('GET', 'me')).user.email;
  const tok = async (u: string, body: Row = {}) => (await owner.ok('POST', u, body)).link.split('#link=')[1];
  const t = await tok(`w/${b}/invite`, { email: mail, role: 'sales', admin: false }), q = new Person();
  assert.equal((await q.ok('POST', 'link/info', { token: t })).hasAccount, true);
  await q.no(401, 'POST', 'link/accept', { token: t, password: 'a-guessed-password' }); await q.ok('POST', 'link/accept', { token: t, password: PW });
  await q.no(410, 'POST', 'link/accept', { token: t, password: PW }); assert.equal((await q.ok('GET', 'me')).workspaces.length, 2);
  const r = await tok(`users/${(await p.ok('GET', 'me')).user.id}/reset-link`); await new Person().ok('POST', 'link/accept', { token: r, password: 'a whole new password' });
  await p.no(401, 'GET', 'me'); await p.no(401, 'POST', 'login', { email: mail, password: PW });
  const i = await tok(`w/${a}/invite`, { email: 'late@example.com', role: 'all', admin: false }); await owner.ok('POST', `w/${a}/invite/${(await owner.ok('GET', `w/${a}/team`)).invites[0].id}/cancel`, {}); await new Person().no(410, 'POST', 'link/info', { token: i });
  await owner.ok('POST', `w/${b}/archive`, {}); await owner.no(404, 'GET', `w/${b}`);
});

test('builder validates linked records, revisions and owner access', async () => {
  const { id } = await owner.ok('POST', 'apps', { template: 'studio' });
  const url = 'apps/' + id;
  const read = () => owner.ok('GET', url);
  await new Person().no(401, 'GET', url);
  const member = await join(await space(), 'all', true);
  await member.no(403, 'GET', url);
  await owner.no(503, 'POST', 'apps', {prompt:'Build a shop'});
  const save = {action:'save', revision:1, entity:'clients',cells:{name:'Ada',email:'a@example.com'}};
  const write = (b:Row,status=200)=>status===200? owner.ok('POST',url+'/records',b):owner.no(status,'POST',url+'/records',b);
  await write({...save,cells:{name:'  '}},400);
  await write({...save,file:{name:'bad.exe',data:'YWJj'}},400);
  await write({...save,file:{name:'notes.txt',data:'YWJj'}});
  const [file]=(await read()).files;
  assert.equal(file.filename,'notes.txt');
  assert.equal(file.payload,undefined);
  const download=url+'/files/'+file.id;
  assert.equal((await owner.ok('GET',download)).payload,'YWJj');
  await member.no(403,'GET',download);
  await write(save,409);
  await write({...save,revision:2},400);
  const client = (await read()).rows[0].id;
  const project = {action:'save',entity:'projects',revision:2,cells:{title:'Example',client,budget:0}};
  await write({...project,cells:{...project.cells,budget:-1}},400);
  await write({...project,cells:{...project.cells,client:id}},400);
  await write(project);
  const pid=(await read()).rows.find((r:Row)=>r.entity==='projects').id;
  await write({action:'delete',revision:3,id:client},409);
  await write({...project,id:pid,revision:3,cells:{title:'Updated',client}});
  assert.equal((await read()).rows.find((r:Row)=>r.id===pid).cells.title,'Updated');
  await write({action:'delete',revision:4,id:pid});
  await write({action:'delete',revision:5,id:client});
  assert.deepEqual((await read()).rows,[]);
  await owner.no(404,"GET",download);
});
