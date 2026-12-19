import { Fail, newId } from './auth.ts';
import { Cfg, Fields, Import, MODULES, TYPES, type Module, type Sync, type Type } from './schema.ts';
import type { Q, Row } from './db.ts';

export interface Access { tenant: string; user: string; admin: boolean; role: string | null; can: Set<Module>; }
type Data = Partial<Record<Type, Row[]>>;

const MODULE: Record<Type, Module> = { contacts: 'contacts', items: 'stock', deals: 'deals', orders: 'orders', invs: 'invoices', events: 'schedule' };
const TABLE: Record<Type, string> = { contacts: 'contacts', items: 'items', deals: 'deals', orders: 'orders', invs: 'invoices', events: 'events' };
/** Interface name -> column, for everything that can be edited directly ("lines" are handled apart). */
const COLS: Record<Type, Record<string, string>> = {
  contacts: { name: 'name', org: 'org', city: 'city', phone: 'phone', tag: 'tag' },
  items: { name: 'name', min: 'min', price: 'price', sup: 'sup', inc: 'inc' },
  deals: { title: 'title', c: 'contact_id', value: 'value', stage: 'stage', owner: 'owner', due: 'due', f: 'fields' },
  orders: { title: 'title', c: 'contact_id', total: 'total', d: 'day' },
  invs: { title: 'title', c: 'contact_id', total: 'total', due: 'due' },
  events: { title: 'title', who: 'who', day: 'day', h: 'hour', len: 'len', c: 'contact_id' },
};
const val = (k: string, v: unknown) => k === 'f' ? JSON.stringify(v) : v;
const D = (c: string) => `to_char(${c}, 'YYYY-MM-DD')`;

export async function access(q: Q, user: Row, tenant: string, cfg?: Cfg): Promise<Access> {
  const [r] = await q(`select t.cfg, m.role_id, m.admin from tenants t left join members m on m.tenant_id = t.id and m.user_id = $2
    where t.id = $1 and t.archived_at is null`, [tenant, user.id]);
  if (!r || (!user.studio && !r.role_id)) throw new Fail(404, 'This workspace does not exist, or you no longer have access to it.');
  const admin = user.studio || r.admin, role = ((cfg ?? r.cfg) as Cfg).roles.find(x => x.id === r.role_id);
  return { tenant, user: user.id, admin, role: r.role_id, can: new Set(admin ? MODULES : role ? MODULES.filter(m => m === 'home' || !role.hide.includes(m)) : []) };
}
const need = (a: Access, ...m: Module[]) => { if (m.some(x => !a.can.has(x))) throw new Fail(403, 'Your role does not allow that.'); };
export const needAdmin = (a: Access) => { if (!a.admin) throw new Fail(403, 'Only an administrator can do that.'); };

/** Opens a change to one workspace. Raising rev locks the row, so changes to a workspace run one after another. */
export async function begin(q: Q, user: Row, tenant: string) {
  const a = await access(q, user, tenant);
  const [t] = await q('update tenants set rev = rev + 1 where id = $1 and archived_at is null returning *', [tenant]);
  if (!t) throw new Fail(404, 'This workspace does not exist.');
  return { a: await access(q, user, tenant), t };   // read again: access may have changed while waiting for the lock
}
const audit = (q: Q, a: Access, action: string, record?: string, detail?: unknown) =>
  q('insert into audit (tenant_id, user_id, action, record, detail) values ($1, $2, $3, $4, $5::jsonb)', [a.tenant, a.user, action, record ?? null, detail === undefined ? null : JSON.stringify(detail)]);

/* ---------- Reading ---------- */
const group = (rows: Row[], key: string) => { const m = new Map<string, Row[]>(); for (const { [key]: k, ...r } of rows) m.get(k)?.push(r) ?? m.set(k, [r]); return m; };

async function load(q: Q, a: Access, type: Type, ids?: string[]): Promise<Row[]> {
  const p: unknown[] = ids ? [a.tenant, ids] : [a.tenant], w = `x.tenant_id = $1 and x.deleted_at is null${ids ? ' and x.id = any($2::text[])' : ''} order by x.seq`;
  const child = (col: string) => `tenant_id = $1 and ${ids ? `${col} = any($2::text[])` : `${col} is not null`}`;
  if (type === 'contacts') return q(`select id, name, org, city, phone, tag from contacts x where ${w}`, p);
  if (type === 'events') return q(`select id, title, who, ${D('day')} as day, hour::float8 as h, len::float8 as len, contact_id as c from events x where ${w}`, p);
  if (type === 'invs') return q(`select id, no, title, contact_id as c, total::float8 as total, ${D('due')} as due, paid_at is not null as paid from invoices x where ${w}`, p);
  if (type === 'items') {
    const rows = await q(`select id, name, min::float8 as min, price::float8 as price, sup, inc::float8 as inc from items x where ${w}`, p);
    // The latest 30 movements in full; anything older is summed, so the level is always the total of what is sent.
    const moves = group(await q(`select item_id, ${D('max(day)')} as d, sum(qty)::float8 as q, case when n > 30 then 'Earlier history' else max(why) end as w from
      (select *, row_number() over (partition by item_id order by id desc) as n from stock_moves where ${child('item_id')}) m
      group by item_id, n > 30, case when n > 30 then 0 else id end order by min(id)`, p).then(r => r), 'item_id');
    return rows.map(r => ({ ...r, moves: moves.get(r.id) ?? [] }));
  }
  const col = type === 'deals' ? 'deal_id' : 'order_id';
  const lines = group(await q(`select ${col}, item_id as i, qty::float8 as q, price::float8 as p from lines where ${child(col)} order by id`, p), col);
  const L = (r: Row) => (lines.get(r.id) ?? []).map(l => l.p == null ? { i: l.i, q: l.q } : l);
  if (type === 'orders') return (await q(`select id, no, title, contact_id as c, total::float8 as total, ${D('day')} as d, status as st from orders x where ${w}`, p)).map(r => ({ ...r, lines: L(r) }));
  const rows = await q(`select x.id, x.title, x.contact_id as c, x.value::float8 as value, x.stage, x.owner, ${D('x.due')} as due, x.fields as f,
    (select o.id from orders o where o.tenant_id = x.tenant_id and o.deal_id = x.id and o.deleted_at is null) as "order" from deals x where ${w}`, p);
  const log = group(await q(`select deal_id, ${D('day')} as d, body as t from deal_notes where ${child('deal_id')} order by id`, p), 'deal_id');
  return rows.map(r => ({ ...r, lines: L(r), log: log.get(r.id) ?? [] }));
}

export async function state(q: Q, user: Row, tenant: string) {
  const a = await access(q, user, tenant);
  const [t] = await q('select cfg, cfg_version, rev::float8 as rev from tenants where id = $1', [tenant]);
  const data: Data = {};
  for (const type of TYPES) data[type] = a.can.has(MODULE[type]) ? await load(q, a, type) : [];
  // Names that visible records refer to, without the rest of a hidden module.
  if (!a.can.has('contacts') && (['deals', 'orders', 'invoices', 'schedule'] as const).some(m => a.can.has(m)))
    data.contacts = await q(`select id, name, org, '' as city, '' as phone, '' as tag from contacts where tenant_id = $1 and deleted_at is null order by seq`, [tenant]);
  if (!a.can.has('stock') && (a.can.has('deals') || a.can.has('orders')))
    data.items = (await q(`select id, name, price::float8 as price from items where tenant_id = $1 and deleted_at is null order by seq`, [tenant])).map(i => ({ ...i, min: 0, sup: '', inc: 0, moves: [] }));
  return { cfg: t.cfg as Cfg, cfgVersion: t.cfg_version, rev: t.rev, admin: a.admin, role: a.role, write: TYPES.filter(x => a.can.has(MODULE[x])), data };
}

/* ---------- Editing ---------- */
async function putLines(q: Q, a: Access, col: 'deal_id' | 'order_id', id: string, lines: { i: string; q: number }[]) {
  await q(`delete from lines where tenant_id = $1 and ${col} = $2`, [a.tenant, id]);
  if (lines.length) await q(`insert into lines (tenant_id, ${col}, item_id, qty) select $1, $2, i, n from unnest($3::text[], $4::numeric[]) with ordinality as u(i, n, o) order by o`,
    [a.tenant, id, lines.map(l => l.i), lines.map(l => l.q)]);
}
const note = (q: Q, a: Access, deal: string, today: string, body: string) =>
  q('insert into deal_notes (tenant_id, deal_id, day, body, user_id) values ($1, $2, $3, $4, $5)', [a.tenant, deal, today, body, a.user]);
const number = async (q: Q, a: Access, col: 'next_order' | 'next_invoice') =>
  (await q(`update tenants set ${col} = ${col} + 1 where id = $1 returning ${col} - 1 as n`, [a.tenant]))[0].n as number;

async function put(q: Q, a: Access, cfg: Cfg, type: Type, id: string, raw: Row, today: string) {
  need(a, MODULE[type]);
  const table = TABLE[type], [old] = await q(`select *, deleted_at is not null as gone from ${table} where tenant_id = $1 and id = $2`, [a.tenant, id]);
  const { lines, ...data } = (old ? Fields[type].partial() : Fields[type]).parse(raw) as Row;
  if (type === 'deals' && data.stage && !cfg.stages.some(s => s.id === data.stage)) throw new Fail(409, 'That stage was removed. Reload and try again.');
  if (type === 'orders' && old && old.status !== 'Open' && (lines || 'total' in data)) throw new Fail(409, 'A completed order can no longer be changed.');
  if (type === 'invs' && old?.paid_at && 'total' in data) throw new Fail(409, 'A paid amount can no longer be changed.');
  const keys = Object.keys(data), vals = keys.map(k => val(k, data[k])), cols = keys.map(k => COLS[type][k]);
  if (old) {
    await q(`update ${table} set deleted_at = null${cols.map((c, i) => `, ${c} = $${i + 3}`).join('')} where tenant_id = $1 and id = $2`, [a.tenant, id, ...vals]);
    if (type === 'invs' && old.gone && old.order_id) await q(`update orders set status = 'Invoiced' where tenant_id = $1 and id = $2`, [a.tenant, old.order_id]);
    if (type === 'deals' && data.stage && data.stage !== old.stage) await note(q, a, id, today, 'Moved to ' + cfg.stages.find(s => s.id === data.stage)!.name);
  } else {
    if (type === 'orders' || type === 'invs') { cols.push('no'); vals.push(await number(q, a, type === 'orders' ? 'next_order' : 'next_invoice')); }
    await q(`insert into ${table} (tenant_id, id, ${cols.join(', ')}) values ($1, $2${cols.map((_, i) => `, $${i + 3}`).join('')})`, [a.tenant, id, ...vals]);
    if (type === 'deals') await note(q, a, id, today, 'Created');
  }
  if (lines) await putLines(q, a, type === 'deals' ? 'deal_id' : 'order_id', id, lines);
  await audit(q, a, !old ? 'create' : old.gone ? 'restore' : 'edit', `${type}/${id}`, raw);
  return type === 'invs' && old?.gone ? old.order_id as string | null : null;
}

async function del(q: Q, a: Access, type: Type, id: string) {
  need(a, MODULE[type]);
  const table = TABLE[type], [old] = await q(`select * from ${table} where tenant_id = $1 and id = $2 and deleted_at is null`, [a.tenant, id]);
  if (!old) return null;
  if (type === 'orders' && old.status !== 'Open') throw new Fail(409, 'A completed order is part of your history and cannot be deleted.');
  if (type === 'invs' && old.paid_at) throw new Fail(409, 'A paid invoice is part of your history and cannot be deleted.');
  if (type === 'items' && (await q(`select 1 from lines l left join deals d on d.tenant_id = l.tenant_id and d.id = l.deal_id left join orders o on o.tenant_id = l.tenant_id and o.id = l.order_id
    where l.tenant_id = $1 and l.item_id = $2 and (d.id is not null and d.deleted_at is null or o.id is not null and o.deleted_at is null) limit 1`, [a.tenant, id])).length)
    throw new Fail(409, `“${old.name}” is used on existing records, so it cannot be deleted.`);
  await q(`update ${table} set deleted_at = now() where tenant_id = $1 and id = $2`, [a.tenant, id]);
  if (type === 'invs' && old.order_id) await q(`update orders set status = 'Fulfilled' where tenant_id = $1 and id = $2`, [a.tenant, old.order_id]);
  await audit(q, a, 'delete', `${type}/${id}`);
  return type === 'invs' ? old.order_id as string | null : null;
}

const changed = async (q: Q, a: Access, ids: Partial<Record<Type, string[]>>) => {
  const out: Data = {};
  for (const t of TYPES) if (ids[t]?.length && a.can.has(MODULE[t])) out[t] = await load(q, a, t, ids[t]);
  return out;
};

export async function sync(q: Q, user: Row, tenant: string, body: Sync) {
  const { a, t } = await begin(q, user, tenant);
  let cfg = t.cfg as Cfg, version = t.cfg_version as number;
  if (body.cfg) {
    needAdmin(a);
    if (body.cfgVersion !== version) throw new Fail(409, 'Someone else changed this workspace’s setup. It has been reloaded.');
    const roles = new Set(body.cfg.roles.map(r => r.id));
    const used = await q(`select role_id from members where tenant_id = $1 union select role_id from links where tenant_id = $1 and expires_at > now()`, [tenant]);
    const lost = used.find(r => !roles.has(r.role_id));
    if (lost) throw new Fail(409, `“${cfg.roles.find(r => r.id === lost.role_id)?.n}” is still in use. Move those people to another role first.`);
    cfg = { ...body.cfg, stages: body.cfg.stages.map((s, i, l) => ({ ...s, won: i === l.length - 1 })) };
    version++;
    await q('update tenants set cfg = $2::jsonb, cfg_version = $3 where id = $1', [tenant, JSON.stringify(cfg), version]);
    await audit(q, a, 'setup');
  }
  const touched: Partial<Record<Type, string[]>> = {};
  const touch = (ty: Type, id: string | null) => { if (id) (touched[ty] ??= []).push(id); };
  for (const type of TYPES) for (const o of body.ops) if (o.op === 'put' && o.type === type) { touch('orders', await put(q, a, cfg, type, o.id, o.data, body.today)); touch(type, o.id); }
  for (const type of [...TYPES].reverse()) for (const o of body.ops) if (o.op === 'del' && o.type === type) touch('orders', await del(q, a, type, o.id));
  // Anything added to a stage while that stage was being removed.
  if (body.cfg) await q('update deals set stage = $2 where tenant_id = $1 and not stage = any($3::text[])', [tenant, cfg.stages[0].id, cfg.stages.map(s => s.id)]);
  return { rev: Number(t.rev), cfgVersion: version, changed: await changed(q, a, touched) };
}

/* ---------- Business actions ---------- */
const find = async (q: Q, a: Access, table: string, id: string) => {
  const [r] = await q(`select * from ${table} where tenant_id = $1 and id = $2 and deleted_at is null`, [a.tenant, id]);
  if (!r) throw new Fail(404, 'That record was deleted. Reload to see the latest.');
  return r;
};
const move = (q: Q, a: Access, item: string, today: string, qty: number, why: string) =>
  q('insert into stock_moves (tenant_id, item_id, day, qty, why, user_id) values ($1, $2, $3, $4, $5, $6)', [a.tenant, item, today, qty, why, a.user]);
const level = async (q: Q, a: Access, item: string) => (await q('select coalesce(sum(qty), 0)::float8 as n from stock_moves where tenant_id = $1 and item_id = $2', [a.tenant, item]))[0].n as number;

export interface ActInput { id: string; today: string; newId?: string; qty?: number; text?: string; }
type Act = (q: Q, a: Access, cfg: Cfg, i: ActInput) => Promise<Partial<Record<Type, string[]>>>;
export const ACTS: Record<string, Act> = {
  async order(q, a, cfg, i) {
    need(a, 'deals', 'orders');
    const d = await find(q, a, 'deals', i.id), oid = i.newId!;
    if ((await q('select 1 from orders where tenant_id = $1 and deal_id = $2 and deleted_at is null', [a.tenant, d.id])).length) throw new Fail(409, 'This already has an order.');
    await q(`insert into orders (tenant_id, id, no, title, contact_id, total, day, deal_id) values ($1, $2, $3, $4, $5, $6, $7, $8)`,
      [a.tenant, oid, await number(q, a, 'next_order'), d.title, d.contact_id, d.value, i.today, d.id]);
    await q(`insert into lines (tenant_id, order_id, item_id, qty) select tenant_id, $3, item_id, qty from lines where tenant_id = $1 and deal_id = $2 order by id`, [a.tenant, d.id, oid]);
    await q('update deals set stage = $3 where tenant_id = $1 and id = $2', [a.tenant, d.id, cfg.stages.at(-1)!.id]);
    await note(q, a, d.id, i.today, cfg.w.order[0] + ' created');
    return { deals: [d.id], orders: [oid] };
  },
  async complete(q, a, cfg, i) {
    need(a, 'orders');
    const o = await find(q, a, 'orders', i.id);
    if (o.status !== 'Open') throw new Fail(409, 'This is already completed.');
    const use = await q(`select l.item_id as id, i.name, sum(l.qty)::float8 as need from lines l join items i on i.tenant_id = l.tenant_id and i.id = l.item_id
      where l.tenant_id = $1 and l.order_id = $2 group by l.item_id, i.name order by l.item_id`, [a.tenant, o.id]);
    for (const u of use) {
      const have = await level(q, a, u.id);
      if (have < u.need) throw new Fail(409, `Not enough ${u.name}: need ${u.need}, have ${have}.`);
      if (u.need) await move(q, a, u.id, i.today, -u.need, `${cfg.w.order[0]} ${o.no}`);
    }
    await q(`update lines l set price = i.price from items i where l.tenant_id = $1 and l.order_id = $2 and i.tenant_id = l.tenant_id and i.id = l.item_id`, [a.tenant, o.id]);
    await q(`update orders set status = 'Fulfilled'${cfg.lineTotal ? ', total = (select coalesce(sum(round(qty * price, 2)), 0) from lines where tenant_id = $1 and order_id = $2)' : ''} where tenant_id = $1 and id = $2`, [a.tenant, o.id]);
    return { orders: [o.id], items: use.map(u => u.id) };
  },
  async invoice(q, a, _cfg, i) {
    need(a, 'orders', 'invoices');
    const o = await find(q, a, 'orders', i.id);
    if (o.status !== 'Fulfilled') throw new Fail(409, o.status === 'Open' ? 'Complete this first.' : 'This is already invoiced.');
    await q(`insert into invoices (tenant_id, id, no, title, contact_id, total, due, order_id) values ($1, $2, $3, $4, $5, $6, $7::date + 14, $8)`,
      [a.tenant, i.newId, await number(q, a, 'next_invoice'), o.title, o.contact_id, o.total, i.today, o.id]);
    await q(`update orders set status = 'Invoiced' where tenant_id = $1 and id = $2`, [a.tenant, o.id]);
    return { orders: [o.id], invs: [i.newId!] };
  },
  async pay(q, a, _cfg, i) {
    need(a, 'invoices');
    const v = await find(q, a, 'invoices', i.id);
    if (v.paid_at) throw new Fail(409, 'This is already marked as paid.');
    await q('update invoices set paid_at = now() where tenant_id = $1 and id = $2', [a.tenant, v.id]);
    return { invs: [v.id] };
  },
  async unpay(q, a, _cfg, i) {
    need(a, 'invoices');
    const v = await find(q, a, 'invoices', i.id);
    await q('update invoices set paid_at = null where tenant_id = $1 and id = $2', [a.tenant, v.id]);
    return { invs: [v.id] };
  },
  async receive(q, a, _cfg, i) {
    need(a, 'stock');
    const x = await find(q, a, 'items', i.id);
    if (!(Number(x.inc) > 0)) throw new Fail(409, 'Nothing is marked as arriving.');
    await move(q, a, x.id, i.today, Number(x.inc), 'Received from ' + (x.sup || 'supplier'));
    await q('update items set inc = 0 where tenant_id = $1 and id = $2', [a.tenant, x.id]);
    return { items: [x.id] };
  },
  async adjust(q, a, _cfg, i) {
    need(a, 'stock');
    const x = await find(q, a, 'items', i.id), have = await level(q, a, x.id);
    if (!i.qty) throw new Fail(400, 'Enter how many to add or take away.');
    if (have + i.qty < 0) throw new Fail(409, `That would take stock below zero. There are ${have}.`);
    await move(q, a, x.id, i.today, i.qty, 'Manual count');
    return { items: [x.id] };
  },
  async note(q, a, _cfg, i) {
    need(a, 'deals');
    await find(q, a, 'deals', i.id);
    if (!i.text?.trim()) throw new Fail(400, 'Write a note first.');
    await note(q, a, i.id, i.today, i.text.trim());
    return { deals: [i.id] };
  },
};
export async function act(q: Q, user: Row, tenant: string, name: string, i: ActInput) {
  const { a, t } = await begin(q, user, tenant);
  const ids = await ACTS[name](q, a, t.cfg, i);
  await audit(q, a, name, i.id, { qty: i.qty });
  return { rev: Number(t.rev), changed: await changed(q, a, ids) };
}

export async function create(q: Q, user: Row, cfg: Cfg, data: Import) {
  const t = newId(), a: Access = { tenant: t, user: user.id, admin: true, role: null, can: new Set(MODULES) };
  const next = (l: { no: number }[], min: number) => Math.max(min, ...l.map(x => x.no + 1));
  await q('insert into tenants (id, cfg, next_order, next_invoice) values ($1, $2::jsonb, $3, $4)', [t, JSON.stringify(cfg), next(data.orders, 1001), next(data.invs, 2001)]);
  const add = (type: Type, r: Row, extra: Row = {}) => {
    const keys = Object.keys(COLS[type]), cols = [...keys.map(k => COLS[type][k]), ...Object.keys(extra)], v = [...keys.map(k => val(k, r[k])), ...Object.values(extra)];
    return q(`insert into ${TABLE[type]} (tenant_id, id, ${cols.join(', ')}) values ($1, $2${cols.map((_, i) => `, $${i + 3}`).join('')})`, [t, r.id, ...v]);
  };
  for (const c of data.contacts) await add('contacts', c);
  for (const i of data.items) { await add('items', i); for (const m of i.moves) await move(q, a, i.id, m.d, m.q, m.w); }
  for (const d of data.deals) { await add('deals', d); await putLines(q, a, 'deal_id', d.id, d.lines); for (const l of d.log) await note(q, a, d.id, l.d, l.t); }
  for (const o of data.orders) { await add('orders', o, { no: o.no, status: o.st }); await putLines(q, a, 'order_id', o.id, o.lines); }
  for (const v of data.invs) await add('invs', v, { no: v.no, paid_at: v.paid ? new Date().toISOString() : null });
  for (const e of data.events) await add('events', e);
  // Completed sample orders get their prices and totals fixed, like orders completed in the app.
  await q(`update lines l set price = i.price from items i, orders o where l.tenant_id = $1 and o.tenant_id = $1 and i.tenant_id = $1 and o.id = l.order_id and o.status <> 'Open' and i.id = l.item_id`, [t]);
  if (cfg.lineTotal) await q(`update orders o set total = (select coalesce(sum(round(qty * price, 2)), 0) from lines where tenant_id = $1 and order_id = o.id) where tenant_id = $1 and status <> 'Open'`, [t]);
  await audit(q, a, 'workspace created');
  return t;
}
