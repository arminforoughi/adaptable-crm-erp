import { z } from 'zod';

// Ids end up in HTML attributes in the interface, so their alphabet is strict.
export const id = z.string().regex(/^[A-Za-z0-9_-]{1,64}$/);
const ref = id.nullable();
const text = (n = 200) => z.string().max(n);
const money = z.number().min(-1e11).max(1e11);
const amount = z.number().min(0).max(1e9);
export const day = z.iso.date().refine(d => d >= '1900-01-01' && d <= '2199-12-31', 'The date is out of range');
export const email = z.string().trim().toLowerCase().pipe(z.email().max(200));
export const password = z.string().min(10, 'Use at least 10 characters for the password').max(200);
const lines = z.array(z.object({ i: id, q: amount })).max(500);

export const MODULES = ['home', 'deals', 'contacts', 'schedule', 'orders', 'stock', 'invoices'] as const;
export type Module = typeof MODULES[number];
const pair = z.tuple([text(40), text(40)]);
const names = z.array(text(80).min(1)).min(1, 'Keep at least one name in each list').max(100);
const unique = <T>(key: (x: T) => string) => (a: T[]) => new Set(a.map(key)).size === a.length;

export const Cfg = z.object({
  name: text(60), kind: text(60).default(''), sample: z.boolean().default(false),
  loc: z.enum(['en-US', 'en-GB', 'en-IE']), cur: z.string().regex(/^[A-Z]{3}$/), lineTotal: z.boolean(),
  logo: z.string().max(300_000).regex(/^data:image\/png;base64,[A-Za-z0-9+/=]+$/).optional(),
  th: z.object({
    ac: z.string().regex(/^#[0-9a-fA-F]{6}$/), nav: z.enum(['side', 'rail', 'top']), fill: z.enum(['brand', 'dark', 'light']),
    font: z.enum(['Barlow', 'Figtree', 'IBM Plex Sans', 'Literata', 'Nunito Sans']),
    r: z.union([z.literal(0), z.literal(2), z.literal(8), z.literal(16)]), den: z.enum(['compact', 'regular', 'roomy']),
  }),
  dealView: z.enum(['board', 'table']), sched: z.enum(['people', 'day']),
  w: z.object({ deal: pair, contact: pair, order: pair, item: pair, invoice: pair, event: pair }),
  mods: z.array(z.enum(MODULES)).length(MODULES.length).refine(unique<string>(x => x), 'A module is listed twice'),
  roles: z.array(z.object({ id, n: text(60), hide: z.array(z.enum(MODULES)) })).min(1).max(30).refine(unique<any>(r => r.id), 'Two roles share an id'),
  people: names, res: names,
  stages: z.array(z.object({ id, name: text(60), won: z.boolean() })).min(2).max(20).refine(unique<any>(s => s.id), 'Two stages share an id'),
  fields: z.array(z.object({ id, label: text(60), type: z.enum(['text', 'number', 'select', 'date', 'check']), card: z.boolean(), opts: z.array(text(100)).max(100) })).max(60).refine(unique<any>(f => f.id), 'Two fields share an id'),
  home: z.array(z.object({ k: z.enum(['kpi', 'stages', 'today', 'next', 'low', 'unpaid']), s: z.enum(['full', 'half']) })).max(6),
});
export type Cfg = z.infer<typeof Cfg>;

// What people may edit directly. Numbers, statuses and stock levels are missing on purpose: only server actions change them.
export const Fields = {
  contacts: z.strictObject({ name: text(), org: text(), city: text(), phone: text(60), tag: text(60) }),
  items: z.strictObject({ name: text(), min: amount, price: amount, sup: text(), inc: amount }),
  deals: z.strictObject({
    title: text(), c: ref, value: money, stage: id, owner: text(80), due: day, lines,
    f: z.record(id, z.union([z.string().max(2000), z.number(), z.boolean(), z.null()])).refine(f => Object.keys(f).length <= 200, 'Too many fields'),
  }),
  orders: z.strictObject({ title: text(), c: ref, total: money, d: day, lines }),
  invs: z.strictObject({ title: text(), c: ref, total: money, due: day }),
  events: z.strictObject({ title: text(), who: text(80), day, h: z.number().min(0).max(24), len: z.number().min(.25).max(24), c: ref }),
};
export type Type = keyof typeof Fields;
export const TYPES = Object.keys(Fields) as Type[];

export const Sync = z.object({
  today: day, cfg: Cfg.optional(), cfgVersion: z.number().int().optional(),
  ops: z.array(z.discriminatedUnion('op', [
    z.object({ op: z.literal('put'), type: z.enum(TYPES as [Type, ...Type[]]), id, data: z.record(z.string(), z.unknown()) }),
    z.object({ op: z.literal('del'), type: z.enum(TYPES as [Type, ...Type[]]), id }),
  ])).max(5000),
});
export type Sync = z.infer<typeof Sync>;

const no = z.number().int().min(1).max(1e9);
const full = <T extends z.ZodObject>(o: T, n = 5000) => z.array(o).max(n);
/** A new workspace's starting records, which may include history. */
export const Import = z.object({
  contacts: full(Fields.contacts.extend({ id })),
  items: full(Fields.items.extend({ id, moves: z.array(z.object({ d: day, q: z.number().min(-1e9).max(1e9), w: text() })).max(1000) })),
  deals: full(Fields.deals.extend({ id, log: z.array(z.object({ d: day, t: text(2000) })).max(1000) })),
  orders: full(Fields.orders.extend({ id, no, st: z.enum(['Open', 'Fulfilled', 'Invoiced']) })),
  invs: full(Fields.invs.extend({ id, no, paid: z.boolean() })),
  events: full(Fields.events.extend({ id })),
});
export type Import = z.infer<typeof Import>;
