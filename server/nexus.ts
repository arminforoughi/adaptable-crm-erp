import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { Fail } from './auth.ts';
import { Cfg, MODULES } from './schema.ts';

/* Turns a plain description of a business into a workspace setup, using Nexus Auto (https://docs.fireworks.ai/nexus/auto).
   The model fills in a small "spec". This file turns it into a real setup, so a bad answer can look odd but cannot
   break a workspace: ids, references and limits are always decided here, never by the model. */

export interface Nexus { key?: string; url?: string; model?: string; timeout?: number; }
export interface Receipt { model: string; ms: number; tokens: number; tries: number; }

const COLOUR = /^#[0-9a-fA-F]{6}$/;
const FONTS = ['Barlow', 'Figtree', 'IBM Plex Sans', 'Literata', 'Nunito Sans'] as const, BLOCKS = ['kpi', 'stages', 'today', 'next', 'low', 'unpaid'] as const;
const s = z.string(), n = z.number(), int = z.number().int();
const word = z.object({ one: s, many: s });
const Shape = z.object({
  name: s, kind: s,
  look: z.object({ accent: s.describe('brand colour as #rrggbb'), menu: z.enum(['side', 'rail', 'top']), menuColour: z.enum(['brand', 'dark', 'light']), font: z.enum(FONTS), corners: z.enum(['square', 'soft', 'round']), spacing: z.enum(['compact', 'regular', 'roomy']) }),
  currency: s.describe('three-letter code'), dates: z.enum(['en-US', 'en-GB', 'en-IE']),
  dealView: z.enum(['board', 'table']), schedule: z.enum(['people', 'day']).describe('people = five days per crew or person, day = one day by the hour'),
  words: z.object({ deal: word, contact: word, order: word, item: word, invoice: word, event: word }),
  menuOrder: z.array(z.enum(MODULES)),
  roles: z.array(z.object({ id: s, name: s, hide: z.array(z.enum(MODULES)) })),
  resources: z.array(s).describe('schedule columns: crews, rooms, vans or people'),
  stages: z.array(z.object({ id: s, name: s })).describe('sales steps in order, the last one means won'),
  fields: z.array(z.object({ id: s, label: s, type: z.enum(['text', 'number', 'select', 'date', 'check']), onCards: z.boolean(), options: z.array(s) })),
  home: z.array(z.object({ block: z.enum(BLOCKS), size: z.enum(['full', 'half']) })),
});
const lines = z.array(z.object({ item: int, quantity: n }));
const Records = z.object({
  people: z.array(s),
  contacts: z.array(z.object({ name: s, company: s, city: s, phone: s, group: s })),
  items: z.array(z.object({ name: s, inStock: n, minimum: n, price: n, supplier: s, arriving: n })),
  deals: z.array(z.object({ title: s, contact: int, value: n, stage: int, owner: int, followUpInDays: int, details: z.array(z.object({ label: s, value: s })), items: lines, note: s })),
  orders: z.array(z.object({ title: s, contact: int, total: n, status: z.enum(['Open', 'Fulfilled', 'Invoiced']), daysAgo: int, items: lines })),
  invoices: z.array(z.object({ title: s, contact: int, total: n, dueInDays: int, paid: z.boolean() })),
  events: z.array(z.object({ title: s, resource: int, contact: int, inDays: int, startHour: n, hours: n })),
});
const Spec = Shape.extend({ records: Records });
type Shape = z.infer<typeof Shape>;

const GUIDE = `You set up a combined CRM and ERP for one small business. The app has fixed modules and you shape them to fit.
Modules: home, deals (sales pipeline), contacts, schedule, orders (work sold), stock, invoices.
Home blocks: kpi (key figures), stages (pipeline value by stage), today (schedule), next (follow-ups due), low (low stock), unpaid (unpaid invoices).
Rules:
- Use the words this business uses every day, in the language the person wrote in. "one" is a single record ("Groom"), "many" is the menu name ("Grooms"). Keep each under 22 characters.
- Put what they look at first each day at the top of the home screen and early in the menu.
- Between 3 and 6 stages, 2 to 5 fields that matter in this trade, 2 to 3 roles. The first role is the owner and hides nothing. Hide modules other roles do not need. Never hide home.
- Only "select" fields have options. Show at most 2 fields on cards.
- Pick an accent colour that suits the business, unless they name one.
Answer with one JSON object that matches this JSON Schema, and nothing else:`;

const clip = (v: string, max: number, or = '') => v.trim().slice(0, max).trim() || or;
const uniq = <T>(a: T[]) => [...new Set(a)];
const lim = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, Number.isFinite(v) ? v : lo));
const fresh = (p: string) => p + randomUUID().replaceAll('-', '').slice(0, 20);

/** Builds a valid setup. With `old`, records keep working: known ids are kept and anything the model must not see is carried over. */
export function toCfg(x: Shape, old?: Cfg): Cfg {
  const keep = <T extends { id: string }>(had: T[] | undefined, p: string) => { const left = new Set(had?.map(h => h.id)); return (id: string) => left.delete(id) ? id : fresh(p); };
  const role = keep(old?.roles, 'r'), stage = keep(old?.stages, 's'), field = keep(old?.fields, 'f');
  const roles = x.roles.slice(0, 8).map((r, i) => ({ id: role(r.id), n: clip(r.name, 60, 'Role ' + (i + 1)), hide: uniq(r.hide).filter(m => m !== 'home') }));
  if (!roles.length) roles.push({ id: fresh('r'), n: 'Owner', hide: [] });
  if (!old) roles[0].hide = [];
  const stages = x.stages.slice(0, 10).map((t, i) => ({ id: stage(t.id), name: clip(t.name, 60, 'Stage ' + (i + 1)), won: false }));
  if (stages.length < 2) throw new Error('stages: give at least 2');
  stages.at(-1)!.won = true;
  const fields = x.fields.slice(0, 20).map(f => {
    const was = old?.fields.find(o => o.id === f.id), opts = f.type === 'select' ? uniq(f.options.map(o => clip(o, 100)).filter(Boolean)).slice(0, 30) : [];
    const type = f.type === 'select' && !opts.length ? 'text' as const : f.type;
    return { id: was && was.type !== type ? fresh('f') : field(f.id), label: clip(f.label, 60, 'Field'), type, card: f.onCards, opts };   // old values would not fit a new type
  });
  const home = x.home.filter((h, i, a) => a.findIndex(o => o.block === h.block) === i).map(h => ({ k: h.block, s: h.size }));
  const w = Object.fromEntries(Object.entries(x.words).map(([k, v]) => [k, [clip(v.one, 40, k), clip(v.many, 40, k + 's')]])) as Cfg['w'];
  const cur = x.currency.trim().toUpperCase(), res = uniq(x.resources.map(r => clip(r, 80)).filter(Boolean)).slice(0, 12);
  const radius = { square: 2, soft: 8, round: 16 } as const;
  return Cfg.parse({
    ...old, name: clip(x.name, 60, old?.name ?? 'New client'), kind: clip(x.kind, 60), sample: old?.sample ?? true, loc: x.dates, cur: currency(cur) ? cur : old?.cur ?? 'USD', lineTotal: old?.lineTotal ?? false,
    th: { ac: COLOUR.test(x.look.accent) ? x.look.accent.toLowerCase() : old?.th.ac ?? '#1f4fd8', nav: x.look.menu, fill: x.look.menuColour, font: x.look.font, r: radius[x.look.corners], den: x.look.spacing },
    dealView: x.dealView, sched: x.schedule, w, mods: uniq([...x.menuOrder, ...(old?.mods ?? MODULES)]), roles, people: old?.people ?? ['Owner'], res: res.length ? res : old?.res ?? ['Team 1'],
    stages, fields, home: home.length ? home : [{ k: 'kpi', s: 'full' }],
  });
}
const currency = (c: string) => Intl.supportedValuesOf('currency').includes(c);

/** Example records in the page's own format, where days count from today. */
function toData(r: z.infer<typeof Records>, cfg: Cfg) {
  const at = <T>(a: T[], i: number) => a[lim(i, 0, a.length - 1)], cash = (v: number) => Math.round(lim(v, 0, 1e7) * 100) / 100;
  const contacts = r.contacts.slice(0, 12).map((c, i) => ({ id: 'c' + i, name: clip(c.name, 200, 'Contact'), org: clip(c.company, 200), city: clip(c.city, 200), phone: clip(c.phone, 60), tag: clip(c.group, 60) }));
  if (!contacts.length) throw new Error('records.contacts: give at least 1');
  const items = r.items.slice(0, 10).map((t, i) => ({ id: 'i' + i, name: clip(t.name, 200, 'Item'), min: Math.round(lim(t.minimum, 0, 1e6)), price: cash(t.price), sup: clip(t.supplier, 200), inc: Math.round(lim(t.arriving, 0, 1e6)), moves: [{ d: -30, q: Math.round(lim(t.inStock, 0, 1e6)), w: 'Opening count' }] }));
  const lined = (l: z.infer<typeof lines>) => l.filter(x => items[x.item]).slice(0, 10).map(x => ({ i: 'i' + x.item, q: Math.round(lim(x.quantity, 1, 1e4)) }));
  const who = (i: number) => at(contacts, i).id;
  const value = (f: Cfg['fields'][number], v: string) => {
    if (f.type === 'number') { const x = parseFloat(v.replace(/[^\d.-]/g, '')); return Number.isFinite(x) ? x : undefined; }
    if (f.type === 'check') return /^(yes|true|1|y|ja|oui|s[ií])$/i.test(v.trim());
    if (f.type === 'select') return f.opts.find(o => o.toLowerCase() === v.trim().toLowerCase());
    if (f.type === 'date') { const x = /^-?\d+$/.test(v.trim()) ? +v : Math.round((Date.parse(v) - Date.now()) / 864e5); return Number.isFinite(x) ? lim(x, -365, 365) : undefined; }
    return clip(v, 2000);
  };
  return {
    contacts, items,
    deals: r.deals.slice(0, 15).map((d, i) => ({
      id: 'd' + i, title: clip(d.title, 200, 'Deal'), c: who(d.contact), value: cash(d.value), stage: at(cfg.stages, d.stage).id, owner: at(cfg.people, d.owner), due: lim(d.followUpInDays, -30, 120),
      f: Object.fromEntries(d.details.flatMap(x => { const f = cfg.fields.find(f => f.label.toLowerCase() === x.label.trim().toLowerCase()), v = f && value(f, x.value); return v === undefined ? [] : [[f!.id, v]]; })),
      lines: lined(d.items), log: [{ d: -1, t: clip(d.note, 2000, 'Created') }],
    })),
    orders: r.orders.slice(0, 10).map((o, i) => ({ id: 'o' + i, no: 1040 + i, title: clip(o.title, 200, 'Order'), c: who(o.contact), total: cash(o.total), st: o.status, d: -lim(o.daysAgo, 0, 90), lines: lined(o.items) })),
    invs: r.invoices.slice(0, 10).map((v, i) => ({ id: 'v' + i, no: 2310 + i, title: clip(v.title, 200, 'Invoice'), c: who(v.contact), total: cash(v.total), due: lim(v.dueInDays, -90, 120), paid: v.paid })),
    events: r.events.slice(0, 25).map((e, i) => ({ id: 'e' + i, title: clip(e.title, 200, 'Booking'), who: at(cfg.res, e.resource), day: lim(e.inDays, 0, 30), h: Math.round(lim(e.startHour, 8, 17) * 4) / 4, len: Math.round(lim(e.hours, .25, 10) * 4) / 4, c: who(e.contact) })),
  };
}

/** The setup as the model sees it. The owners list, the logo and all records stay on this server. */
function toShape(c: Cfg): Shape {
  const corner = (r: number) => r < 5 ? 'square' : r < 12 ? 'soft' : 'round';
  return {
    name: c.name, kind: c.kind, look: { accent: c.th.ac, menu: c.th.nav, menuColour: c.th.fill, font: c.th.font, corners: corner(c.th.r), spacing: c.th.den }, currency: c.cur, dates: c.loc, dealView: c.dealView, schedule: c.sched,
    words: Object.fromEntries(Object.entries(c.w).map(([k, [one, many]]) => [k, { one, many }])) as Shape['words'], menuOrder: c.mods, roles: c.roles.map(r => ({ id: r.id, name: r.n, hide: r.hide })), resources: c.res,
    stages: c.stages.map(t => ({ id: t.id, name: t.name })), fields: c.fields.map(f => ({ id: f.id, label: f.label, type: f.type, onCards: f.card, options: f.opts })), home: c.home.map(h => ({ block: h.k, size: h.s })),
  };
}

interface Message { role: 'system' | 'user' | 'assistant'; content: string; }
async function ask(o: Nexus, messages: Message[], schema: unknown, signal: AbortSignal, strict: boolean) {
  const r = await fetch((o.url || 'https://api.fireworks.ai/inference/v1') + '/chat/completions', {
    method: 'POST', signal, headers: { authorization: 'Bearer ' + o.key, 'content-type': 'application/json' },
    body: JSON.stringify({ model: o.model || 'auto', messages, max_tokens: 12000, ...(strict && { response_format: { type: 'json_schema', json_schema: { name: 'setup', schema } } }) }),
  });
  if (!r.ok) { await r.body?.cancel(); console.error(`Fireworks answered ${r.status}`); return { status: r.status }; }
  const j: any = await r.json();
  return { status: 200, text: String(j.choices?.[0]?.message?.content ?? ''), model: String(j.model ?? 'unknown'), tokens: Number(j.usage?.total_tokens) || 0 };
}
/** Models sometimes wrap JSON in a code fence or a sentence. */
const json = (t: string) => { t = t.replace(/<think>[\s\S]*?<\/think>/g, ''); const a = t.indexOf('{'), b = t.lastIndexOf('}'); if (a < 0 || b < a) throw new Error('The answer held no JSON object'); return JSON.parse(t.slice(a, b + 1)); };
const why = (e: unknown) => e instanceof z.ZodError ? e.issues.slice(0, 6).map(i => `${i.path.join('.')}: ${i.message}`).join('; ') : (e as Error).message;
export class InvalidGeneration extends Fail {
  reason: string;
  constructor(reason: string, message?: string) {
    super(502, message ? `${message} ${reason.slice(0, 500)}` : 'Nexus sent a setup that does not work, twice. Nothing was changed. Try describing it differently.');
    this.reason = reason;
  }
}

// Keep the provider's structured-output schema inline for compatibility. The system
// prompt can reference repeated definitions, especially for create + edit patches.
// Only static schema data is cached, never prompts, documents or replies.
const contracts = new WeakMap<z.ZodType,{shape:unknown; text:string}>();
function contract(schema:z.ZodType) {
  let cached=contracts.get(schema);
  if (!cached) {
    const shape=z.toJSONSchema(schema);
    const inline=JSON.stringify(shape);
    const compact=JSON.stringify(z.toJSONSchema(schema,{reused:'ref'}));
    cached={shape,text:compact.length<inline.length ? compact : inline};
    contracts.set(schema,cached);
  }
  return cached;
}

/** Asks Nexus, checks the answer and, if it does not fit, sends the problem back once. */
export async function run<T>(o: Nexus, system: string, user: string, schema: z.ZodType, build: (x: any) => T, failureMessage?: string): Promise<{ out: T; by: Receipt }> {
  if (!o.key) throw new Fail(503, 'Nexus is not connected. Add FIREWORKS_API_KEY to the .env file and restart the server.');
  const {shape,text} = contract(schema), t0 = performance.now(), signal = AbortSignal.timeout(o.timeout ?? 60_000);
  const messages: Message[] = [{ role: 'system', content: `${system}\n${text}` }, { role: 'user', content: user }];
  let strict = true, tokens = 0, tries = 0, bad = 0, problem = 'No usable JSON answer was returned.';
  try {
    while (tries < 4) {
      tries++;
      const r = await ask(o, messages, shape, signal, strict);
      if (r.status === 400 && strict) { strict = false; continue; }   // the model behind `auto` may not support enforced schemas
      if (r.status === 403) throw new Fail(502, 'Fireworks denied model access. Check your plan or set NEXUS_MODEL to a model you can use.');
      if (r.status === 401) throw new Fail(502, 'Nexus did not accept the API key. Check FIREWORKS_API_KEY.');
      if (r.status === 402 || r.status === 429) throw new Fail(503, 'Nexus is at its limit right now. Try again in a minute.');
      if (r.status !== 200) throw new Fail(502, 'Nexus could not answer. Try again.');
      tokens += r.tokens!;
      try { return { out: build(schema.parse(json(r.text!))), by: { model: r.model!.split('/').at(-1)!, ms: Math.round(performance.now() - t0), tokens, tries } }; }
      catch (e) {
        problem = why(e);
        if (bad++) break;
        messages.push({ role: 'assistant', content: r.text! || '(empty)' }, { role: 'user', content: `That does not fit: ${problem}. Send the whole corrected JSON object.` });
      }
    }
  } catch (e: any) {
    if (e instanceof Fail) throw e;
    if (e.name === 'TimeoutError') throw new Fail(504, 'Nexus took too long. Nothing was changed. Try again.');
    console.error(e); throw new Fail(502, 'Could not reach Nexus. Nothing was changed.');
  }
  throw new InvalidGeneration(problem, failureMessage);
}

export const invent = (o: Nexus, text: string) => run(o, GUIDE, `The business, in the person's own words:\n"""${text}"""\n
Set ids to "". Also invent example records so the app looks lived-in: 2-3 people, 6 contacts, 5 items, 7 deals spread over all stages, 3 orders (one of each status), 4 invoices (one late, one paid), 8 events over the next 4 days with at least 3 today (inDays 0).
Use realistic prices. All people, companies and phone numbers must be made up; use 555-01xx style numbers. contact, item, stage, owner and resource are positions in the lists, starting at 0. In a deal, "details" holds one value per field, by label; give dates as days from today.`,
  Spec, (x: z.infer<typeof Spec>) => { const cfg = toCfg(x); cfg.people = uniq(x.records.people.map(p => clip(p, 80)).filter(Boolean)).slice(0, 8); if (!cfg.people.length) cfg.people = ['Owner']; return { cfg, data: toData(x.records, cfg) }; });

export const change = (o: Nexus, text: string, cfg: Cfg) => run(o, GUIDE, `This is the current setup:\n${JSON.stringify(toShape(cfg))}\n
Make this change, and leave everything it does not mention exactly as it is:\n"""${text}"""\n
Return the whole setup. Keep the id of every role, stage and field that stays. Use "" for new ones.`, Shape, (x: Shape) => ({ cfg: toCfg(x, cfg) }));
