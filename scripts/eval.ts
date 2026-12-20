/* Runs real descriptions and changes through Nexus and reports what came back. It uses your key and spends credits (12 requests or more).
   npm run eval            prints the table
   npm run eval -- --json  prints every setup as well */
import { existsSync } from 'node:fs';
import { change, invent, type Receipt } from '../server/nexus.ts';
import type { Cfg } from '../server/schema.ts';

if (existsSync('.env')) process.loadEnvFile('.env');
const nexus = { key: process.env.FIREWORKS_API_KEY, url: process.env.NEXUS_URL || undefined, model: process.env.NEXUS_MODEL || undefined };
if (!nexus.key) { console.error('Add FIREWORKS_API_KEY to .env first.'); process.exit(1); }

type Check = [name: string, pass: boolean];
const fields = (c: Cfg) => c.fields.map(f => `${f.label} ${f.opts.join(' ')}`).join(' | ').toLowerCase();
// Each business names details that must turn up as fields.
const BUILD: [string, RegExp[], string?][] = [
  ['Mobile dog groomer in Austin with two vans. I need each dog\'s breed, coat type and whether it bites.', [/breed/, /coat/, /bit/], 'USD'],
  ['Wedding florist in Bristol. Couples book a consultation, then approve a sample. Wedding date and venue matter most.', [/date/, /venue/], 'GBP'],
  ['Film camera rental in Toronto. Every booking needs a deposit and a return date, and we run out of lenses.', [/deposit/, /return/], 'CAD'],
  ['Bike repair shop in Leeds. Track the bike model and whether the customer wants a loan bike.', [/model|bike/, /loan/], 'GBP'],
  ['Physiotherapy clinic in Dublin with three therapists. Record the injury and number of sessions.', [/injur/, /session/], 'EUR'],
  ['Commercial window cleaning in Sydney. Note the number of floors and how often we visit.', [/floor/, /often|frequen|visit/], 'AUD'],
];
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b), ids = (a: { id: string }[]) => a.map(x => x.id);
const CHANGE: [string, (a: Cfg, b: Cfg) => Check[]][] = [
  ['Add a renewal date field.', (a, b) => [['field added', b.fields.some(f => /renew/i.test(f.label) && f.type === 'date')], ['rest kept', ids(a.fields).every(i => ids(b.fields).includes(i)) && same(ids(a.stages), ids(b.stages)) && same(a.w, b.w)]]],
  ['Call customers "Members" everywhere.', (a, b) => [['word changed', /member/i.test(b.w.contact[1])], ['rest kept', same(a.w.deal, b.w.deal) && same(ids(a.stages), ids(b.stages)) && same(ids(a.fields), ids(b.fields))]]],
  ['Add a "Deposit paid" stage just before the last one.', (a, b) => [['stage placed', /deposit/i.test(b.stages.at(-2)?.name ?? '')], ['rest kept', ids(a.stages).every(i => ids(b.stages).includes(i)) && same(ids(a.fields), ids(b.fields))]]],
  ['Hide invoices from everyone except the first role.', (a, b) => [['hidden', b.roles.slice(1).every(r => r.hide.includes('invoices')) && !b.roles[0].hide.includes('invoices')], ['rest kept', same(a.w, b.w) && same(ids(a.roles), ids(b.roles))]]],
  ['Make it dark green with a menu across the top.', (a, b) => [['look changed', b.th.nav === 'top' && b.th.ac !== a.th.ac], ['rest kept', same(a.w, b.w) && same(ids(a.stages), ids(b.stages))]]],
  ['Put low stock first on the home screen.', (a, b) => [['moved', b.home[0]?.k === 'low'], ['rest kept', same(a.w, b.w) && same(ids(a.fields), ids(b.fields))]]],
];
const rows: string[] = [], times: number[] = []; let passed = 0, total = 0, base: Cfg | undefined;
async function one(kind: string, text: string, f: () => Promise<{ cfg: Cfg; by: Receipt; checks: Check[] }>) {
  const t = text.length > 48 ? text.slice(0, 47) + '…' : text;
  try {
    const { cfg, by, checks } = await f(), bad = checks.filter(c => !c[1]).map(c => c[0]);
    total += checks.length; passed += checks.length - bad.length; times.push(by.ms);
    rows.push(`| ${kind} | ${t} | ${by.model} | ${(by.ms / 1000).toFixed(1)} | ${by.tokens} | ${by.tries} | ${bad.length ? 'missed: ' + bad.join(', ') : 'all met'} |`);
    if (process.argv.includes('--json')) console.log(JSON.stringify(cfg));
    return cfg;
  } catch (e) { total++; rows.push(`| ${kind} | ${t} | | | | | failed: ${(e as Error).message} |`); }
}
await Promise.all(BUILD.map(async ([text, want, cur], i) => {
  const cfg = await one('Build', text, async () => { const { out: { cfg }, by } = await invent(nexus, text); return { cfg, by, checks: [...want.map(r => [r.source, r.test(fields(cfg))] as Check), ['own words', !/^(deal|opportunit)/i.test(cfg.w.deal[0])], ['currency', cfg.cur === cur]] }; });
  if (!i) base = cfg;
}));
if (base) await Promise.all(CHANGE.map(([text, check]) => one('Change', text, async () => { const { out: { cfg }, by } = await change(nexus, text, base!); return { cfg, by, checks: check(base!, cfg) }; })));
times.sort((a, b) => a - b);
console.log(`| Kind | Request | Model | Seconds | Tokens | Tries | Checks |\n|---|---|---|---|---|---|---|\n${rows.join('\n')}\n\n${passed} of ${total} checks met. Middle time ${times.length ? (times[times.length >> 1] / 1000).toFixed(1) : '-'} s, slowest ${times.length ? (times.at(-1)! / 1000).toFixed(1) : '-'} s. ${new Date().toISOString().slice(0, 10)}`);
