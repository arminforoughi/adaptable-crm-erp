/* Connects the interface in index.html to the server: sign-in, saving, permissions and the team screen.
   The page keeps editing its own copy of the data. After each change this file works out what differs from the
   server's copy and sends only that. Steps with consequences (orders, stock, invoices) run on the server first. */
{
const $ = s => document.querySelector(s), clone = o => JSON.parse(JSON.stringify(o));
const TYPES = ['contacts', 'items', 'deals', 'orders', 'invs', 'events'];
let c, me, W = null, timer, running = null, lastFail = '', T = null;
const X = window.CRM_LIVE = { ready: false, studio: false, changed, boot };

class Refused extends Error { constructor(status, body) { super(body?.error || 'The server did not answer properly.'); this.status = status; this.body = body; } }
async function api(path, body, opt = {}) {
  const r = await fetch('/api/' + path, body === undefined ? {} : { method: 'POST', headers: { 'content-type': 'application/json', 'x-crm': '1' }, body: JSON.stringify(body), ...opt });
  const j = await r.json().catch(() => null);
  if (!r.ok) throw new Refused(r.status, j);
  return j;
}

/* ---------- Page format <-> server format: the page counts days from today, the server stores dates ---------- */
const DAYS = { deals: 'due', orders: 'd', invs: 'due', events: 'day' }, ISO = /^\d{4}-\d\d-\d\d$/;
const dateFields = cfg => cfg.fields.filter(f => f.type === 'date').map(f => f.id);
function incoming(type, r, cfg) {
  r = clone(r);
  if (DAYS[type]) r[DAYS[type]] = c.off(r[DAYS[type]]);
  if ('c' in r) r.c ??= '';
  if (type === 'items') r.moves.forEach(m => m.d = c.off(m.d));
  if (type === 'deals') { r.log.forEach(l => l.d = c.off(l.d)); if (!r.order) delete r.order; for (const f of dateFields(cfg)) if (ISO.test(r.f[f])) r.f[f] = c.off(r.f[f]); else delete r.f[f]; }
  return r;
}
const KEEP = { contacts: ['name', 'org', 'city', 'phone', 'tag'], items: ['name', 'min', 'price', 'sup', 'inc'], deals: ['title', 'c', 'value', 'stage', 'owner', 'due', 'f', 'lines'], orders: ['title', 'c', 'total', 'd', 'lines'], invs: ['title', 'c', 'total', 'due'], events: ['title', 'who', 'day', 'h', 'len', 'c'] };
function outgoing(type, r, cfg) {
  const o = {};
  for (const k of KEEP[type]) o[k] = k === 'c' ? r.c || null : k === DAYS[type] ? c.iso(r[k]) : k === 'lines' ? r.lines.map(l => ({ i: l.i, q: l.q })) : r[k];
  if (type === 'deals') { const dates = dateFields(cfg); o.f = Object.fromEntries(Object.entries(r.f).filter(([, v]) => v != null).map(([k, v]) => [k, dates.includes(k) && typeof v === 'number' ? c.iso(v) : v])); }
  return o;
}
const flat = (type, r, cfg) => Object.fromEntries(Object.entries(outgoing(type, r, cfg)).map(([k, v]) => [k, JSON.stringify(v)]));

/* ---------- Loading ---------- */
const remember = (k, v) => { try { localStorage.setItem('crm-' + k, JSON.stringify(v)); } catch {} };
const recall = k => { try { return JSON.parse(localStorage.getItem('crm-' + k)); } catch { return null; } };
async function load(id, quiet) {
  const s = await api('w/' + id), seen = recall('view-' + id) || {}, old = c.S.cl[id];
  c.newDay();
  const data = Object.fromEntries(TYPES.map(t => [t, s.data[t].map(r => incoming(t, r, s.cfg))]));
  const own = Math.max(0, s.cfg.roles.findIndex(r => r.id === s.role));
  const role = s.admin ? Math.min(old?.data ? old.role : 0, s.cfg.roles.length - 1) : own;
  c.S.cl[id] = { cfg: s.cfg, data, admin: s.admin, role, page: old?.data ? old.page : seen.page || 'home' };
  c.S.cur = id;
  W = { id, rev: s.rev, ver: s.cfgVersion, write: s.write, cfg: JSON.stringify(s.cfg), seen: {}, day: c.iso(0) };
  for (const t of s.write) W.seen[t] = new Map(data[t].map(r => [r.id, flat(t, r, s.cfg)]));
  c.clearHist(); remember('last', id);
  if (!s.admin) c.u.cust = false;
  if (!quiet) { c.u.open = null; c.u.own = ''; c.u.day = 0; T = null; }
  c.all(); status('Saved');
}
async function profile() {
  me = await api('me'); X.studio = me.user.studio;
  const was = c.S.cl;
  c.S.cl = Object.fromEntries(me.workspaces.map(w => [w.id, was[w.id] || { cfg: { name: w.name, th: { ac: w.ac } } }]));
}
async function enter(id) {
  await profile();
  account();
  id = [id, recall('last'), me.workspaces[0]?.id].find(x => x && c.S.cl[x]);
  if (!id) return gate(me.user.studio ? `<h1>Welcome, ${c.esc(me.user.name)}</h1><p>Create a workspace for your first client. You can change everything about it later.</p><button class="btn p" data-a="newclient">Create a workspace</button>` : `<h1>No workspaces yet</h1><p>You are signed in as ${c.esc(me.user.email)}, but you don't have access to a workspace. Ask for an invitation.</p><button class="btn" data-a="logout">Sign out</button>`);
  await load(id); gate(''); X.ready = true;
  if (location.hash === '#demo') c.A.demo();
}

/* ---------- Saving ---------- */
function status(t, bad) { const e = $('#sync'); if (e) { e.textContent = t; e.classList.toggle('bad', !!bad); } }
function changed() { remember('view-' + c.S.cur, { page: c.K().page }); if (!W || c.S.cur !== W.id) return; if (pending()) { status('Saving…'); clearTimeout(timer); timer = setTimeout(flush, 500); } }
function diff() {
  const k = c.S.cl[W.id], ops = [], next = {};
  for (const type of W.write) {
    const seen = W.seen[type]; next[type] = new Map();
    for (const r of k.data[type]) {
      const now = flat(type, r, k.cfg), was = seen.get(r.id); next[type].set(r.id, now);
      const keys = Object.keys(now).filter(x => !was || was[x] !== now[x]);
      if (keys.length) ops.push({ op: 'put', type, id: r.id, data: Object.fromEntries(keys.map(x => [x, JSON.parse(now[x])])) });
    }
    for (const id of seen.keys()) if (!next[type].has(id)) ops.push({ op: 'del', type, id });
  }
  const cfg = JSON.stringify(k.cfg), body = { today: today(), ops };
  if (cfg !== W.cfg) { body.cfg = k.cfg; body.cfgVersion = W.ver; }
  return { body, next, cfg, dirty: ops.length > 0 || !!body.cfg };
}
// Dates are worked out from the day the data was loaded; this is the real current day.
const today = () => { const d = new Date(); return [d.getFullYear(), d.getMonth() + 1, d.getDate()].map(n => String(n).padStart(2, '0')).join('-'); };
const pending = () => !!W && !c.dm && diff().dirty;

/** Sends what changed. Resolves to true once the server has everything. One request runs at a time. */
function flush() { return running ??= send().finally(() => { running = null; }); }
async function send() {
  clearTimeout(timer);
  while (W && !c.dm) {
    const w = W, d = diff();
    if (!d.dirty) { status('Saved'); return true; }
    status('Saving…');
    try {
      const r = await api(`w/${w.id}/sync`, d.body);
      if (w !== W) return false;
      w.seen = d.next; w.cfg = d.cfg; w.ver = r.cfgVersion; stamp(r.rev); lastFail = '';
      if (merge(r.changed, true)) redraw();
    } catch (e) { return failed(e); }
  }
  return false;
}
const stamp = rev => { W.rev = rev === W.rev + 1 ? rev : 0; };   // a gap means someone else saved too, so the next check reloads
async function failed(e) {
  if (!(e instanceof Refused) || e.status >= 500) {
    status(e instanceof Refused ? 'Not saved, retrying' : 'Offline, will retry', true);
    if (e instanceof Refused && e.message !== lastFail) c.toast(lastFail = e.message);
    clearTimeout(timer); timer = setTimeout(flush, 4000); return false;
  }
  if (e.status === 401) { signedOut(); return false; }
  c.toast(e.message);
  try { await load(W.id, true); } catch (x) { if (x.status === 401) signedOut(); else if (x.status === 404) lost(); else { status('Offline, will retry', true); timer = setTimeout(flush, 4000); } }
  return false;
}
/** Takes records from the server. After a save, only what the server decides is copied, so newer typing is kept. */
function merge(ch, partial) {
  const k = c.S.cl[W.id]; let any = false;
  for (const type in ch) for (const raw of ch[type]) {
    const r = incoming(type, raw, k.cfg), l = k.data[type], i = l.findIndex(x => x.id === r.id);
    if (partial) { if (i >= 0) for (const f of ['no', 'st', 'paid', 'order']) if (f in r && l[i][f] !== r[f]) { l[i][f] = r[f]; any = true; } continue; }
    if (i < 0) l.push(r); else l[i] = r;
    W.seen[type]?.set(r.id, flat(type, r, k.cfg)); any = true;
  }
  return any;
}
function redraw() { c.bar(); c.nav(); c.main(); if (!c.typing()) c.drawer(); }
let acting = false;
async function act(name, id, extra = {}) {
  if (acting) return false;
  acting = true;
  try {
    if (!await flush()) return false;
    const r = await api(`w/${W.id}/act/${name}`, { id, today: today(), ...extra });
    merge(r.changed); stamp(r.rev); c.clearHist(); status('Saved');
    return true;
  } catch (e) {
    if (e.status === 401) signedOut(); else if (e instanceof Refused) { c.toast(e.message); if (e.status === 404 || e.status === 409) await load(W.id, true).catch(() => {}); } else c.toast('No connection, so nothing was changed. Try again in a moment.');
    return false;
  } finally { acting = false; }
}
/* Picks up what other people changed. */
async function check() {
  if (!X.ready || !W || c.dm || running || acting || document.hidden || c.typing() || pending()) return;
  const w = W;
  try { const { rev } = await api(`w/${w.id}/rev`); if (w === W && !c.typing() && !pending() && !running && !acting && (rev !== w.rev || w.day !== today())) await load(w.id, true); }
  catch (e) { if (e.status === 401) signedOut(); else if (e.status === 404) lost(); }
}
async function lost() { X.ready = false; W = null; c.S.cur = null; c.toast('You no longer have access to that workspace.'); await enter().catch(() => signedOut()); }
setInterval(check, 15000);
addEventListener('visibilitychange', check);
// Never show a leave-page dialog. Best-effort delivery complements inline save status.
addEventListener('pagehide', () => {
  if (!X.ready || !W || running || !pending()) return;
  api(`w/${W.id}/sync`, diff().body, {keepalive:true}).catch(() => {});
});

/* ---------- Sign-in screens ---------- */
document.head.insertAdjacentHTML('beforeend', `<style>
body:has(#gate:not([hidden])) :is(#stage,#bar){display:none}#gate{grid-row:1/3;background:var(--bg);display:grid;grid-template-columns:minmax(0,5fr) minmax(0,7fr);overflow:auto;--r:8px;--ac:light-dark(#111113,#fff);--on:light-dark(#fff,#111)}
#gate[hidden]{display:none}#gate>div{background:#ffb800;display:grid;grid-template-rows:5fr 3fr 4fr}#gate>div i:nth-child(1){background:#ffb800}#gate>div i:nth-child(2){background:#c2281d}#gate>div i:nth-child(3){background:#007c89}
#gate section{align-self:center;padding:32px clamp(20px,7vw,96px);display:grid;gap:18px;max-width:640px;width:100%;justify-items:start}#gate h1{font-size:36px;line-height:1.1}#gate form{display:grid;gap:14px;width:100%;max-width:380px}#gate p{max-width:52ch}
#gate .btn{justify-self:start}.err{color:var(--bad);font-weight:600}.err:empty{display:none}
@media(max-width:700px){#gate{grid-template-columns:minmax(0,1fr);grid-template-rows:72px 1fr}#gate>div{grid-template:1fr/5fr 3fr 4fr}#gate section{align-self:start}}
#sync{font-size:13px;color:#c9c9d0;white-space:nowrap;padding:0 4px}#sync.bad{color:#ffb4ae;font-weight:600}
.mem{display:grid;gap:6px;background:var(--lift);border:1px solid var(--line);border-radius:8px;padding:10px 12px}.mem>div{display:flex;gap:8px;flex-wrap:wrap;align-items:center}.mem small{overflow-wrap:anywhere}
</style>`);
document.body.insertAdjacentHTML('beforeend', '<div id="gate"><div aria-hidden="true"><i></i><i></i><i></i></div><section id="gs"><p>Loading…</p></section></div>');
$('#undo').insertAdjacentHTML('beforebegin', '<span id="sync" role="status"></span>');
$('#cust').insertAdjacentHTML('afterend', '<button id="acct" data-a="account" hidden></button>');
let onGate = null;
function gate(html, submit) { onGate = submit; $('#gate').hidden = !html; $('#bar').inert = $('#stage').inert = !!html; if (html) { $('#gs').innerHTML = html; $('#gs input:not([readonly])')?.focus(); } else $('#gs').innerHTML = ''; }
const field = (id, label, type, auto, ex = '') => `<label class="f">${label}<input class="in" id="${id}" type="${type}" autocomplete="${auto}" required ${ex}></label>`;
const form = (h, body, btn) => `<h1>${h}</h1><form data-f="gate">${body}<p class="err" id="gerr" role="alert"></p><button class="btn p">${btn}</button></form>`;
const NEWPW = 'minlength="10" maxlength="200"';
async function authKit(invite) {
  const r = await fetch('/auth/start', {method:'POST',headers:{'x-crm':'1','content-type':'application/json'},body:JSON.stringify({to:'/crm', invite})});
  if (!r.ok) return gate('<h1>Unable to start sign-in</h1>');
  location.assign((await r.json()).url);
}
function login(note = '') {
  if (me?.workos) return authKit();
  gate(form('Sign in', (note ? `<p>${c.esc(note)}</p>` : '') + field('ge', 'Email', 'email', 'username') + field('gp', 'Password', 'password', 'current-password') + '<p class="mut">Forgot your password? Ask the person who invited you for a reset link.</p>', 'Sign in'),
    async () => { await api('login', { email: $('#ge').value, password: $('#gp').value }); await enter(); });
}
function signedOut() {
  const unsaved = X.ready && pending(); X.ready = false; W = null; clearTimeout(timer); $('#acct').hidden = true; status(''); c.A.shut();
  login(unsaved ? 'You were signed out before your last change was saved. Sign in and make it again.' : 'You were signed out. Sign in to carry on.');
}
async function boot(ctx) {
  c = ctx; c.S = { cur: null, cl: {} }; wire();
  const m = location.hash.match(/^#(setup|link)=([\w-]+)$/);
  if (m) history.replaceState(null, '', location.pathname);   // keeps the one-time link out of history
  try {
    if (m?.[1] === 'link') return await link(m[2]);
    await enter();
  } catch (e) {
    if (e.status === 401 && e.body?.workos) return authKit();
    if (e.status === 401 && e.body?.setup) {
      if (!m) return gate('<h1>Almost ready</h1><p>This server has no owner yet. Open the setup link that it printed when it started.</p>');
      return gate(form('Create the owner account', '<p>The owner can create client workspaces and open all of them.</p>' + field('gn', 'Your name', 'text', 'name') + field('ge', 'Email', 'email', 'username') + field('gp', 'Password, at least 10 characters', 'password', 'new-password', NEWPW), 'Create account'),
        async () => { await api('setup', { token: m[2], name: $('#gn').value, email: $('#ge').value, password: $('#gp').value }); await enter(); });
    }
    if (e.status === 401) return login();
    console.error(e); gate(`<h1>Can't reach the server</h1><p>${c.esc(e instanceof Refused ? e.message : 'Check your connection, then reload the page.')}</p>`);
  }
}
async function link(token) {
  let l; try { l = await api('link/info', { token }); } catch (e) { return gate(`<h1>This link doesn't work</h1><p>${c.esc(e.message)}</p><button class="btn" data-a="tologin">Go to sign in</button>`); }
  const who = `<label class="f">Email<input class="in" value="${c.esc(l.email)}" type="email" autocomplete="username" readonly></label>`, fresh = field('gp', 'New password, at least 10 characters', 'password', 'new-password', NEWPW);
  const go = async () => { const r = await api('link/accept', { token, name: $('#gn')?.value, password: $('#gp').value }); await enter(r.workspace); };
  if (l.workos) return authKit(token);
  if (l.kind === 'reset') return gate(form('Choose a new password', who + fresh, 'Save and sign in'), go);
  gate(form(`Join ${c.esc(l.workspace)}`, l.hasAccount ? '<p>You already have an account. Sign in to add this workspace to it.</p>' + who + field('gp', 'Password', 'password', 'current-password') : field('gn', 'Your name', 'text', 'name') + who + fresh, 'Join'), go);
}
function account() { const b = $('#acct'); b.hidden = false; b.textContent = me.user.name; b.title = 'Your account'; }

/* ---------- Replacements for steps that must happen on the server ---------- */
function wire() {
  const { A, F, PT } = c, word = k => c.C().w[k][0];
  const real = { A: { ...A }, F: { ...F } };
  const on = (set, name, fn) => { const was = real[set][name]; c[set][name] = (...a) => c.dm && was ? was(...a) : fn(...a); };
  const say = (m, a, l) => { c.all(); c.toast(m, a, l); };

  on('A', 'demo', async () => { if (X.ready && await flush()) real.A.demo(); });
  on('A', 'client', async e => { if (e.id === c.S.cur || !await flush()) return; try { await load(e.id); $('#main').scrollTop = 0; } catch (x) { x.status === 401 ? signedOut() : c.toast(x.message); } });
  on('A', 'mkorder', async e => {
    const d = c.by('deals', e.id), id = 'o' + c.uid(); if (d.order) return c.show('order', d.order);
    if (await act('order', d.id, { newId: id })) { if (c.sees('orders')) c.K().page = 'orders'; say(`${word('order')} created from ${d.title}`); c.show('order', id); }
  });
  on('A', 'fulfil', async e => { const had = c.by('orders', e.id).lines.length; if (await act('complete', e.id)) say(had ? 'Completed. Stock updated.' : 'Completed.'); });
  on('A', 'bill', async e => { const id = 'v' + c.uid(); if (await act('invoice', e.id, { newId: id })) { say(word('invoice') + ' created'); c.show('invoice', id); } });
  on('A', 'pay', async e => { if (await act('pay', e.id)) say('Marked as paid', `data-a="unpay" data-id="${c.esc(e.id)}"`, 'Undo'); });
  on('A', 'unpay', async e => { if (await act('unpay', e.id)) say('Marked as unpaid'); });
  on('A', 'receive', async e => { if (await act('receive', e.id)) say('Received into stock'); });
  on('F', 'adj', async id => { const qty = +$('#adj').value; if (qty && await act('adjust', id, { qty })) c.all(); });
  on('F', 'note', async id => { const text = $('#note').value.trim(); if (text && await act('note', id, { text })) { c.all(); $('#note')?.focus(); } });
  /** Saves a new workspace, given in the page's format, and opens it. */
  X.create = async k => {
    c.newDay();
    const data = Object.fromEntries(TYPES.map(t => [t, k.data[t].map(r => ({
      id: r.id, ...outgoing(t, r, k.cfg),
      ...(t === 'items' && { moves: r.moves.map(m => ({ ...m, d: c.iso(m.d) })) }), ...(t === 'deals' && { log: r.log.map(l => ({ ...l, d: c.iso(l.d) })) }),
      ...(t === 'orders' && { no: r.no, st: r.st }), ...(t === 'invs' && { no: r.no, paid: r.paid }) }))]));
    if (W && !await flush()) throw new Error('Your last change is not saved yet. Try again in a moment.');
    const { id } = await api('workspaces', { cfg: k.cfg, data }); await enter(id);
  };
  on('F', 'client', async () => {
    const b = $('#modal .btn.p'), sample = $('#ns').checked, k = c.made(); if (!k) return;
    b.disabled = true;
    if (!sample) { k.data = Object.fromEntries(TYPES.map(t => [t, []])); Object.assign(k.cfg, { sample: false, people: [me.user.name], res: ['Team 1'] }); }
    try { await X.create(k); A.shut(); Object.assign(c.u, { cust: true, tab: 'Look' }); say(k.cfg.name + ' is ready to customize'); }
    catch (e) { c.toast(e.message); } finally { b.disabled = false; }
  });
  F.gate = async () => {
    const b = $('#gs .btn.p'), err = $('#gerr'); b.disabled = true; err.textContent = '';
    try { await onGate(); } catch (e) { err.textContent = e instanceof Refused ? e.message : "Can't reach the server. Try again in a moment."; } finally { b.disabled = false; }
  };
  A.tologin = () => login();
  A.logout = async () => { if (W && !await flush()) return c.toast('Your last change is not saved yet. Try again in a moment.'); const out = await api('logout', {}).catch(() => ({})); if(out.url)return location.assign(out.url); X.ready = false; W = null; location.reload(); };
  A.account = () => me.workos ? c.modal(`<h2>${c.esc(me.user.name)}</h2><p>Signed in through WorkOS</p><button class="btn" data-a="logout">Sign out</button>`) : c.modal(`<h2>${c.esc(me.user.name)}</h2><p>${c.esc(me.user.email)}</p><h3>Change password</h3>${field('pc', 'Current password', 'password', 'current-password')}${field('pn', 'New password, at least 10 characters', 'password', 'new-password', NEWPW)}<p class="mut">This signs you out on your other devices.</p><div class="row2"><button class="btn p">Change password</button> <button type="button" class="btn" data-a="logout">Sign out</button> <button type="button" class="btn" data-a="shut">Close</button></div>`, 'pass');
  F.pass = async () => { try { await api('password', { current: $('#pc').value, next: $('#pn').value }); A.shut(); c.toast('Password changed'); } catch (e) { c.toast(e.message); } };

  /* Team */
  const roles = v => c.C().roles.map(r => `<option value="${c.esc(r.id)}" ${r.id === v ? 'selected' : ''}>${c.esc(r.n)}</option>`).join('');
  const rname = id => c.esc(c.C().roles.find(r => r.id === id)?.n);
  const team = async () => { const id = W.id; try { const t = await api(`w/${id}/team`); if (id === W?.id) { T = t; if (c.u.tab === 'Team' && c.u.cust) c.panel(); } } catch (e) { c.toast(e.message); } };
  const tell = async (path, body, done) => { try { if (!await flush()) return; const r = await api(path, body); if (W) W.rev = 0; done?.(r); await team(); } catch (e) { c.toast(e.message); await team(); } };
  PT.Team = () => {
    if (c.dm) return '<p>Team members are managed in your own workspaces.</p>';
    if (!T) { team(); return '<p>Loading…</p>'; }
    return `<p>People only see and change what their role allows. Set that up under Menu. Administrators can do everything here.</p>
    <div class="rows">${T.members.map(m => `<div class="mem"><div><b>${c.esc(m.name)}</b></div><small>${c.esc(m.email)}</small><div><select class="in" aria-label="Role for ${c.esc(m.name)}" data-mem="${c.esc(m.id)}">${roles(m.role)}</select><label class="k"><input type="checkbox" data-mem="${c.esc(m.id)}" ${m.admin ? 'checked' : ''}>Administrator</label></div><div>${T.studio && !me.workos ? `<button class="btn s" data-a="resetpw" data-id="${c.esc(m.id)}">Password reset link</button>` : ''}<button class="btn s" data-a="rmmem" data-id="${c.esc(m.id)}">Remove</button></div></div>`).join('') || '<p class="mut">Nobody has joined yet.</p>'}
    ${T.invites.map(i => `<div class="mem"><b>${c.esc(i.email)}</b><small>Invited as ${rname(i.role)}${i.admin ? ', administrator' : ''}</small><div><button class="btn s" data-a="rminv" data-id="${c.esc(i.id)}">Cancel invitation</button></div></div>`).join('')}</div>
    <form data-f="invite" class="grp"><b>Invite someone</b><input class="in" id="ie" type="email" required placeholder="Email" aria-label="Email"><select class="in" id="ir" aria-label="Role">${roles()}</select><label class="k"><input type="checkbox" id="ia">Administrator</label><button class="btn p">Create invitation link</button></form>
    ${T.studio ? '<button class="btn" data-a="archive">Archive this workspace</button>' : ''}`;
  };
  const showLink = (h, p) => r => c.modal(`<h2>${h}</h2><p>${p}</p><input class="in" id="cfgt" readonly aria-label="Link" value="${c.esc(r.link)}"><div><button type="button" class="btn p" data-a="copy">Copy link</button> <button type="button" class="btn" data-a="shut">Done</button></div>`);
  F.invite = () => { const email = $('#ie').value; return tell(`w/${W.id}/invite`, { email, role: $('#ir').value, admin: $('#ia').checked }, showLink('Send this link', `Only ${c.esc(email)} should get it. It works once, for seven days, and is not shown again.`)); };
  A.rminv = e => tell(`w/${W.id}/invite/${e.id}/cancel`, {});
  A.resetpw = e => tell(`users/${e.id}/reset-link`, {}, showLink('Password reset link', 'It works once, for one day, and lets whoever opens it choose a new password. Send it only to that person.'));
  const reviewChange = (h, p, btn, a, id = '') => c.modal(`<h2>${h}</h2><p>${p}</p><div><button type="button" class="btn p" data-a="${a}" data-id="${c.esc(id)}">${btn}</button> <button type="button" class="btn" data-a="shut">Cancel</button></div>`);
  A.rmmem = e => reviewChange(`Remove ${c.esc(T.members.find(m => m.id === e.id)?.name)}?`, 'They lose access to this workspace straight away. What they entered stays.', 'Remove', 'rmmem2', e.id);
  A.rmmem2 = e => { A.shut(); return tell(`w/${W.id}/member/${e.id}/remove`, {}); };
  A.archive = () => reviewChange(`Archive ${c.esc(c.C().name)}?`, 'Nobody will be able to open it. Its records stay in the database, but there is no button to bring it back.', 'Archive', 'archive2');
  A.archive2 = async () => { A.shut(); try { if (!await flush()) return; await api(`w/${W.id}/archive`, {}); X.ready = false; W = null; c.S.cur = null; c.u.cust = false; await enter(); } catch (e) { c.toast(e.message); } };
  document.addEventListener('change', e => { const id = e.target.dataset?.mem; if (!id) return; const b = e.target.closest('.mem'); tell(`w/${W.id}/member/${id}`, { role: b.querySelector('select').value, admin: b.querySelector('input').checked }); });
}
}
