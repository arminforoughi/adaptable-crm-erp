import { z } from 'zod';
import { Fail } from './auth.ts';

export const key = z.string().regex(/^[a-z][a-z0-9_]{0,39}$/).refine(k => !Object.hasOwn(Object.prototype, k));
export const label = z.string().trim().min(1).max(60);
export const bindings = {
  group: { type: 'select', label: 'Stage or category' },
  date: { type: 'date', label: 'Calendar or start date' },
  end: { type: 'date', label: 'End date' },
  amount: { type: 'number', label: 'Amount to total' },
  quantity: { type: 'number', label: 'Stock count' },
  minimum: { type: 'number', label: 'Reorder level' },
} as const;
type Binding = keyof typeof bindings;

// Each workflow combines a view, required field roles and built-in interactions.
// Both the picker and validation consume these definitions.
export const components = {
  table: { label: 'Table', workflow: 'Sort and compare all fields.', requires: [] },
  cards: { label: 'Cards', workflow: 'Browse profiles and catalogs with selected highlights.', requires: [] },
  board: { label: 'Board', workflow: 'Move work between stages and total each lane.', requires: ['group'] },
  calendar: { label: 'Calendar', workflow: 'Book by day and review the monthly agenda.', requires: ['date'] },
  timeline: { label: 'Timeline', workflow: 'Compare project durations and spot overlaps.', requires: ['date','end'] },
  queue: { label: 'Queue', workflow: 'Triage requests by status and change decisions inline.', requires: ['group'] },
  stock: { label: 'Stock', workflow: 'Adjust quantities and find items at or below reorder level.', requires: ['quantity'] },
  ledger: { label: 'Ledger', workflow: 'Review amounts with filtered totals and averages.', requires: ['amount'] },
} satisfies Record<string, {label:string; workflow:string; requires:Binding[]}>;
export const view = z.enum(Object.keys(components) as [keyof typeof components, ...(keyof typeof components)[]]);
export const blocks = { counts:'Collection totals', metrics:'Key figures', upcoming:'Upcoming dates', charts:'Breakdowns', alerts:'Stock alerts', quick:'Quick add' };
export const themes = { classic:'Classic', compact:'Compact', editorial:'Editorial', bold:'Bold' };
export const catalog = { components, bindings, blocks, themes };
const enumKeys = <T extends string>(obj:Record<T,string>) => z.enum(Object.keys(obj) as [T,...T[]]);
export const style = {
  name: label, accent: z.string().regex(/^#[a-fA-F0-9]{6}$/), layout: z.enum(['side', 'top']),
  theme: enumKeys(themes).optional(), start: key.nullable().optional(),
  dashboard: z.array(enumKeys(blocks)).min(1).max(Object.keys(blocks).length).optional(),
};
export const ui = z.strictObject({
  group:key, date:key, end:key, amount:key, quantity:key, minimum:key,
  views:z.array(view).max(Object.keys(components).length), highlights:z.array(key).max(6), open:z.enum(['profile','edit']), addLabel:label,
}).partial();
export const pageStyle = {view:view.optional(), ui:ui.optional()};

type Page = {label:string; view:z.infer<typeof view>; ui?:z.infer<typeof ui>; fields:{key:string;type:string;unique?:boolean}[]};
export function validatePage(e:Page) {
  const options = e.ui ?? {};
  const fail = (message:string) => { throw new Fail(400, e.label+' — '+message); };
  for (const name of Object.keys(bindings) as Binding[]) {
    const k = options[name];
    if (!k) continue;
    const f = e.fields.find(f=>f.key===k);
    const {type,label} = bindings[name];
    if (!f || f.type!==type || (type==='number' && f.unique)) fail(label+' needs a '+type+' field that is not an identifier');
  }
  if (options.date && options.date===options.end) fail('Choose two different dates');
  if (options.minimum && options.minimum===options.quantity) fail('Choose different quantity and reorder fields');
  if (options.minimum && !options.quantity) fail('Choose a quantity for the reorder level');
  const highlights = options.highlights ?? [];
  if (new Set(highlights).size!==highlights.length || highlights.some(k=>!e.fields.slice(1).some(f=>f.key===k)))
    fail('Choose distinct highlight fields other than the title');
  if (options.end && e.fields.filter(f=>f.type==='date').length<2) fail('An end date needs a separate start date');
  if (options.views && new Set(options.views).size!==options.views.length) fail('Duplicate view shortcut');
  for (const mode of new Set([e.view,...options.views??[]])) {
    for (const role of components[mode].requires) {
      if (options[role]) continue;
      // Dates and selects have a stable field-order fallback. Never guess which number to modify.
      const type = bindings[role].type;
      if (type==='number') fail('Set ui.'+role+' to a numeric field key');
      if (e.fields.filter(f=>f.type===type).length < (role==='end' ? 2 : 1))
        fail(role==='end' ? 'Timelines require two date fields' : mode+' requires a '+type+' field');
    }
  }
}

// Keep retrieval local and bounded. Only static examples enter the system message.
const recipes = [
  { match:/stock|inventor|warehouse|suppl|reorder|quantity|sku/i, name:'Inventory', sample:{view:'stock',ui:{quantity:'on_hand',minimum:'reorder_at',addLabel:'Add item'}}, note:'Use number fields, min 0 for counts. For individually tracked vehicles or properties use cards instead.' },
  { match:/appoint|bookin|clinic|salon|schedul|reserv|visit|test.drive|viewing/i, name:'Appointments', sample:{view:'calendar',ui:{date:'visit_date',group:'status',highlights:['customer','time'],addLabel:'Book visit'}}, note:'Link to a customer directory. Use text for a time of day.' },
  { match:/approval|approve|triage|ticket|requests?|dispatch|review queue|repair|support/i, name:'Requests', sample:{view:'queue',ui:{group:'status',date:'due',highlights:['requester','priority']}}, note:'Use meaningful decision options in workflow order. Queue actions change the status field.' },
  { match:/pipeline|sales|leads?|opportunit|recruit|candidate|kanban|deal(s|ership)?\b/i, name:'Pipeline', sample:{view:'board',ui:{group:'stage',amount:'value',highlights:['contact','value']}}, note:'Use ordered select stages. Omit amount when deals have no additive measure.' },
  { match:/timeline|projects?|construction|milestone|gantt|start.date|end.date/i, name:'Projects', sample:{view:'timeline',ui:{date:'start',end:'due',group:'stage',highlights:['owner']}}, note:'Use two dates for durations. With only a deadline choose calendar or board.' },
  { match:/ledger|invoic|expenses?|transactions?|payments?|accounts?|revenue|budget/i, name:'Ledger', sample:{view:'ledger',ui:{amount:'amount',date:'posted',group:'category'}}, note:'Use a numeric amount in a single unit. Prefer the compact theme.' },
  { match:/directory|clients?|contacts?|customers?|listings?|agents?|patients?|properties|vehicles?/i, name:'Directory', sample:{view:'cards',ui:{open:'profile',highlights:['email','phone'],addLabel:'Add contact'}}, note:'Use references from related pages to show linked work in the profile.' },
];

export function guideFor(base:string, prompt:string, hints:string[] = []) {
  const context = hints.join(' ');
  const matches = recipes.filter(r=>r.match.test(prompt));
  const extra = recipes.filter(r=>!matches.includes(r) && r.match.test(context));
  const examples = [...matches,...extra].slice(0,3).map(r=>r.name+' '+JSON.stringify(r.sample)+' '+r.note);
  return [base,
    'Pick a workflow per page. table or cards always work. board and queue require a select (ui.group), calendar a date (ui.date), timeline two dates (ui.date, ui.end). Selects and dates default to field order. stock requires ui.quantity and optionally ui.minimum, ledger requires ui.amount. Bind numeric roles only to non-unique numbers. ui.amount can also total board lanes.',
    'Use field keys on this page. Set ui.views to 0–2 useful extra view shortcuts, meeting the same requirements. ui.highlights lists up to 6 distinct non-title keys. ui.open profile shows linked records; edit opens the form. ui.addLabel names the creation action. Keep the design sparse. Set start to a page key for daily operations or null for Overview. dashboard lists ordered Overview blocks. theme sets visual style. Page edits merge ui keys. Omit unrelated settings.',
    ...(examples.length ? ['Relevant patterns to adapt to available fields and user language. User instructions take priority.',...examples] : []),
  ].join('\n');
}
