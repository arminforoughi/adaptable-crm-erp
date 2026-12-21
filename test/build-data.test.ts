import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openDb } from '../server/db.ts';
import { buildApp } from '../server/app.ts';
import { documents, mapSheets, normalizeMappings, validateRecords, type BuildRecord } from '../server/build-data.ts';

const spec = { name: 'Orders', accent: '#123456', layout: 'side', entities: [
  { key: 'customers', label: 'Customers', view: 'table', fields: [{ key: 'name', label: 'Name', type: 'text', required: true }, { key: 'code', label: 'Code', type: 'text', unique: true }] },
  { key: 'orders', label: 'Orders', view: 'table', fields: [{ key: 'title', label: 'Title', type: 'text', required: true }, { key: 'customer', label: 'Customer', type: 'ref', target: 'customers', required: true }, { key: 'amount', label: 'Amount', type: 'number', min: 0 }] },
] };
const docs = [{ name: 'orders.xlsx', sheets: [
  { name: 'Customers', headers: ['Name', 'Code'], rows: [['Ada', 'C01']] },
  { name: 'Orders', headers: ['Title', 'Customer', 'Amount'], rows: [['First order', 'C01', '12.5']] },
] }];
const maps = [
  { document: 0, sheet: 0, entity: 'customers', fields: [{ field: 'name', column: 0 }, { field: 'code', column: 1 }] },
  { document: 0, sheet: 1, entity: 'orders', fields: [{ field: 'title', column: 0 }, { field: 'customer', column: 1, targetField: 'code' }, { field: 'amount', column: 2 }] },
];
test('spreadsheet values, links, limits and batch validation', () => {
  const batch = mapSheets(spec, documents.parse(docs), maps), resolved = validateRecords(spec, batch);
  assert.equal(resolved[1].cells.customer, resolved[0].id);
  assert.equal(resolved[1].cells.amount, 12.5);
  assert.throws(() => validateRecords(spec, [...batch, { ...batch[0], key: 'duplicate' }]), /duplicate Code/);
  assert.throws(() => validateRecords(spec, [{ ...batch[1], cells: { title: 'Bad', customer: 'missing' } }]), /invalid Customer/);
  assert.deepEqual(mapSheets(spec, docs, [...maps, maps[0]]), batch);
  assert.equal(documents.safeParse([{ name: 'huge.pdf', text: 'x'.repeat(60001) }]).success, false);
});
const csv = [{ name: 'orders.csv', sheets: [{ name: 'Sheet 1', headers: ['Customer', 'Code', 'Order', 'Amount'], rows: [['Ada', 'C01', 'First', '12.5'], ['Ada', 'C01', 'Second', '20']] }] }];
const csvMaps = [
  { document: 0, sheet: 0, entity: 'customers', fields: [{ field: 'name', column: 0 }, { field: 'code', column: 1 }] },
  { document: 0, sheet: 0, entity: 'orders', fields: [{ field: 'title', column: 2 }, { field: 'customer', column: 1, targetField: 'code' }, { field: 'amount', column: 3 }] },
];
test('flat CSV supports multiple entities, merges duplicate mappings and refuses conflicting parents', () => {
  const mappings = [...csvMaps, csvMaps[0]];
  assert.equal(normalizeMappings(spec, csv, mappings).length, 2);
  const batch = mapSheets(spec, csv, mappings), resolved = validateRecords(spec, batch);
  assert.equal(batch.length, 3);
  assert.equal(batch.filter(r => r.entity === 'customers').length, 1);
  const customer = resolved.find(r => r.entity === 'customers')!;
  assert.ok(resolved.filter(r => r.entity === 'orders').every(r => r.cells.customer === customer.id));
  assert.deepEqual(resolved.filter(r => r.entity === 'orders').map(r => r.cells.amount), [12.5, 20]);
  assert.throws(() => mapSheets(spec, csv, [{ ...csvMaps[0], document: 1 }]), /zero-based indexes/);
  assert.throws(() => mapSheets(spec, csv, [...csvMaps, { ...csvMaps[0], fields: [{ field: 'name', column: 2 }] }]), /conflicting columns/);
  const conflicting = structuredClone(csv);conflicting[0].sheets[0].rows[1][0] = 'Different customer';
  assert.throws(() => mapSheets(spec, conflicting, csvMaps), /conflicting source values/);
});
test('seed generation, file preview, atomic confirmation, retries and sample cleanup', async () => {
  const db = await openDb({});
  const app = await buildApp({ db, appUrl: 'http://localhost', setupToken: 'test', nexus: { key: 'fake' } });
  const oldFetch = globalThis.fetch;
  let csvAttempts = 0, csvRepaired = false;
  const samples: BuildRecord[] = [
    { key: 'c1', entity: 'customers', cells: { name: 'Sample Ada', code: 'S01' }, source: 'sample' },
    { key: 'o1', entity: 'orders', cells: { title: 'Sample order', customer: 'c1', amount: 10 }, source: 'sample' },
  ];
  globalThis.fetch = async (_input, init) => {
    const request = JSON.parse(String(init?.body)), system = request.messages[0].content;
    let mapping = maps;
    if (!system.startsWith('Design a small') && !system.startsWith('Create fictional') && request.messages[1].content.includes('orders.csv')) {
      csvAttempts++;
      csvRepaired = request.messages.some((m: { content: string }) => m.content.includes('Unknown source'));
      mapping = csvAttempts === 1 ? [{ ...csvMaps[0], document: 1 }] : [...csvMaps, csvMaps[0]];
    }
    const content = system.includes('For file edits') ? {
      patch:{pages:[{key:'orders',view:'calendar',add:[{key:'due',label:'Due',type:'date'}]}]},
      mappings:maps, records:[], warnings:[]
    } : system.startsWith('Design a small') ? spec : system.startsWith('Create fictional') ? { records: samples } : { spec, mappings: mapping, records: [], warnings: [] };
    return new Response(JSON.stringify({ model: 'test', choices: [{ message: { content: JSON.stringify(content) } }] }), { headers: { 'content-type': 'application/json' } });
  };
  try {
    const setup = await app.inject({ method: 'POST', url: '/api/setup', headers: { 'x-crm': '1' }, payload: { token: 'test', name: 'Owner', email: 'owner@example.com', password: 'test password long' } });
    assert.equal(setup.statusCode, 200, setup.body);
    const cookie = `crm=${setup.cookies[0].value}`;
    const call = (url: string, payload?: object) => app.inject({ method: payload ? 'POST' : 'GET', url: '/api/apps' + url, headers: { 'x-crm': '1', cookie }, ...(payload ? { payload } : {}) });
    const seeded = await call('', { prompt: 'Build order tracking', seedData: true });
    assert.equal(seeded.statusCode, 200, seeded.body);
    const id = seeded.json().id, loaded = (await call('/' + id)).json();
    assert.equal(loaded.rows.length, 2);
    assert.ok(loaded.rows.every((r: {source:string}) => r.source === 'sample'));
    assert.equal((await call('/' + id + '/clear-samples', { revision: 1 })).statusCode, 200);
    assert.equal((await call('/' + id)).json().rows.length, 0);
    const update = await call('/'+id+'/prepare-edit',{revision:2,documents:docs,importData:true});
    assert.equal(update.statusCode,200,update.body);
    const prepared = update.json().prepared;
    assert.equal((await call('/'+id)).json().rows.length,0);
    const edit = (revision:number, plan:object)=>call('/'+id+'/edit',{revision,prepared:plan});
    assert.equal((await edit(2,{patch:{pages:[{key:'orders',view:'calendar'}]},records:[]})).statusCode,400);
    const saved = await edit(2,prepared);
    assert.equal(saved.statusCode,200,saved.body);
    assert.equal((await edit(2,prepared)).statusCode,409);
    const duplicate = await edit(3,{patch:{name:'Rollback'},records:[...prepared.records].reverse()});
    assert.equal(duplicate.statusCode,400,duplicate.body);
    const after = (await call('/'+id)).json();
    assert.equal(after.spec.name,'Orders');
    assert.equal(after.spec.entities[1].view,'calendar');
    assert.equal(after.rows.length,2);
    assert.equal(after.revision,3);
    const preview = await call('/prepare', { prompt: 'Build from this workbook', documents: docs });
    assert.equal(preview.statusCode, 200, preview.body);
    const plan = preview.json().prepared;
    assert.equal((await call('/' + plan.id)).statusCode, 404);
    const bad = await call('', { prompt: 'Confirm imported app', prepared: { ...plan, records: [{ ...plan.records[1], cells: { title: 'Bad', customer: 'missing' } }] } });
    assert.equal(bad.statusCode, 400, bad.body);
    assert.equal((await call('/' + plan.id)).statusCode, 404);
    const confirmed = await call('', { prompt: 'Confirm imported app', prepared: plan });
    assert.equal(confirmed.statusCode, 200, confirmed.body);
    assert.equal((await call('', { prompt: 'Confirm imported app', prepared: plan })).statusCode, 200);
    const imported = (await call('/' + plan.id)).json();
    assert.equal(imported.rows.length, 2);
    const customer = imported.rows.find((r:{entity:string})=>r.entity==='customers');
    const order = imported.rows.find((r:{entity:string})=>r.entity==='orders');
    assert.equal(order.cells.customer, customer.id);
    assert.equal(order.source, 'import');
    assert.equal((await app.inject('/api/apps/' + plan.id)).statusCode, 401);
    const csvPreview = await call('/prepare', { prompt: 'Import customers and orders from this CSV', documents: csv });
    assert.equal(csvPreview.statusCode, 200, csvPreview.body);
    assert.equal(csvAttempts, 2);
    assert.equal(csvRepaired, true);
    assert.equal(csvPreview.json().prepared.records.length, 3);
    assert.equal(csvPreview.json().mappingNotes.length, 2);
    const csvSaved = await call('', { prompt: 'Confirm CSV app', prepared: csvPreview.json().prepared });
    assert.equal(csvSaved.statusCode, 200, csvSaved.body);
    assert.equal((await call('/' + csvSaved.json().id)).json().rows.length, 3);
  } finally { globalThis.fetch = oldFetch; await app.close(); await db.close(); }
});
