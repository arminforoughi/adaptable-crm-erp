import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createServer, type Server } from 'node:http';
import { openDb, type Db } from '../server/db.ts';
import { buildApp } from '../server/app.ts';
import { change, invent } from '../server/nexus.ts';
import { Cfg } from '../server/schema.ts';
import { spec, shape } from './fake-nexus.ts';

// A stand-in for Nexus, so these tests need no key. Each request takes the next answer from the list.
type Answer = { status?: number; content?: string; wait?: number };
let srv: Server, url = '', queue: Answer[] = [], seen: any[] = [], db: Db;
const says = (...a: (object | Answer | string)[]) => { seen = []; queue = a.map(x => typeof x === 'string' ? { content: x } : 'status' in x || 'wait' in x ? x as Answer : { content: JSON.stringify(x) }); };
before(async () => {
  db = await openDb({});
  srv = createServer((q, r) => { let b = ''; q.on('data', d => b += d).on('end', () => { seen.push({ auth: q.headers.authorization, ...JSON.parse(b) }); const a = queue.shift() ?? { status: 500 };
    setTimeout(() => { r.statusCode = a.status ?? 200; r.end(JSON.stringify({ model: 'accounts/fireworks/models/glm-5p3', usage: { total_tokens: 100 }, choices: [{ message: { content: a.content ?? '' } }] })); }, a.wait ?? 0); }); });
  await new Promise<void>(ok => srv.listen(0, '127.0.0.1', ok)); url = `http://127.0.0.1:${(srv.address() as any).port}`;
});
after(async () => { srv.closeAllConnections(); srv.close(); await db.close(); });
const nx = () => ({ key: 'fw_test', url }), no = (p: Promise<unknown>, status: number, text: RegExp) => assert.rejects(p, (e: any) => { assert.equal(e.status, status); assert.match(e.message, text); return true; });

test('a description becomes a valid workspace, and the receipt names the model', async () => {
  says(spec()); const { out, by } = await invent(nx(), 'dog groomer');
  assert.equal(seen[0].model, 'auto'); assert.equal(seen[0].auth, 'Bearer fw_test'); assert.equal(seen[0].response_format.type, 'json_schema');
  assert.deepEqual([by.model, by.tokens, by.tries], ['glm-5p3', 100, 1]);
  assert.equal(out.cfg.mods.length, 7); assert.equal(out.cfg.stages.at(-1)!.won, true); assert.deepEqual(out.cfg.roles[0].hide, []);
  const bites = out.cfg.fields.find(f => f.label === 'Bites')!; assert.equal(out.data.deals[0].f[bites.id], true);
});
test('wild values are brought into range instead of breaking the workspace', async () => {
  const s = spec(); Object.assign(s.look, { accent: 'red; } body{' }); s.currency = 'DOLLARS'; s.name = 'x'.repeat(500); s.menuOrder = ['stock', 'stock']; s.roles[1].hide = ['home', 'stock'];
  Object.assign(s.records.deals[0], { contact: 99, stage: -5, owner: 44, value: 1e300, followUpInDays: 99999, items: [{ item: 77, quantity: 1 }] }); s.records.events[0].startHour = 900;
  says(s); const { out } = await invent(nx(), 'x y z');
  assert.match(out.cfg.th.ac, /^#[0-9a-f]{6}$/); assert.equal(out.cfg.cur, 'USD'); assert.equal(out.cfg.name.length, 60); assert.equal(out.cfg.mods[0], 'stock'); assert.equal(new Set(out.cfg.mods).size, 7); assert.deepEqual(out.cfg.roles[1].hide, ['stock']);
  const d = out.data.deals[0]; assert.ok(out.data.contacts.some(c => c.id === d.c)); assert.ok(out.cfg.stages.some(x => x.id === d.stage)); assert.equal(d.lines.length, 0); assert.ok(d.value <= 1e7 && d.due <= 120); assert.ok(out.data.events[0].h <= 17);
});
test('a change keeps ids, staff and logo, and sends no staff or logo to the model', async () => {
  says(spec()); const base = (await invent(nx(), 'dog groomer')).out.cfg, old = Cfg.parse({ ...base, people: ['Secret Person'], logo: 'data:image/png;base64,AAAA' });
  const next = shape(); next.stages = [...old.stages.map(s => ({ id: s.id, name: s.name }))]; next.stages.splice(1, 0, { id: '', name: 'Deposit paid' });
  next.fields = old.fields.map(f => ({ id: f.id, label: f.label, type: f.label === 'Bites' ? 'text' : f.type, onCards: f.card, options: f.opts })); next.roles = old.roles.map(r => ({ id: r.id, name: r.n, hide: r.hide }));
  says(next); const { cfg } = (await change(nx(), 'add a deposit stage', old)).out;
  assert.deepEqual(cfg.stages.filter((_, i) => i !== 1).map(s => s.id), old.stages.map(s => s.id)); assert.equal(cfg.stages.filter(s => s.won).length, 1);
  assert.deepEqual(cfg.people, ['Secret Person']); assert.equal(cfg.logo, old.logo); assert.deepEqual(cfg.roles, old.roles);
  assert.notEqual(cfg.fields.find(f => f.label === 'Bites')!.id, old.fields.find(f => f.label === 'Bites')!.id);   // a new type starts empty
  assert.doesNotMatch(JSON.stringify(seen[0].messages), /Secret Person|base64/);
});
test('an answer that does not fit is sent back once, then refused', async () => {
  says('Sure! Here it is: {"name": 5}', '```json\n' + JSON.stringify(spec()) + '\n```'); const { by } = await invent(nx(), 'dog groomer');
  assert.equal(by.tries, 2); assert.equal(by.tokens, 200); assert.match(seen[1].messages.at(-1).content, /does not fit/);
  says('no', 'still no', spec()); await no(invent(nx(), 'dog groomer'), 502, /Nothing was changed/); assert.equal(seen.length, 2);
});
test('models without enforced schemas still work', async () => { says({ status: 400 }, spec()); await invent(nx(), 'dog groomer'); assert.equal(seen[1].response_format, undefined); });
test('problems with Nexus are explained and never expose the key', async () => {
  await no(invent({}, 'x y z'), 503, /FIREWORKS_API_KEY/);
  says({ status: 401 }); await no(invent(nx(), 'x y z'), 502, /API key/);
  says({ status: 429 }); await no(invent(nx(), 'x y z'), 503, /limit/);
  says({ status: 500 }); await no(invent(nx(), 'x y z'), 502, /could not answer/);
  says({ wait: 500 }); await no(invent({ ...nx(), timeout: 60 }, 'x y z'), 504, /too long/);
  await no(invent({ key: 'k', url: 'http://127.0.0.1:1' }, 'x y z'), 502, /Could not reach/);
});
test('only administrators may use it, unless the public demo is on', async () => {
  const on = await buildApp({ db, appUrl: 'http://localhost', setupToken: 't', nexus: nx() }), open = await buildApp({ db, appUrl: 'http://localhost', setupToken: 't', nexus: nx(), publicDemo: true });
  const post = (a: typeof on, u: string, payload: object, cookie = '') => a.inject({ method: 'POST', url: '/api/' + u, headers: { 'x-crm': '1', cookie }, payload });
  says(); assert.equal((await post(on, 'describe', { text: 'dog groomer' })).statusCode, 401); assert.equal(seen.length, 0);
  const jar = (r: any) => 'crm=' + r.cookies[0].value, pw = 'correct horse battery';
  const boss = jar(await post(on, 'setup', { token: 't', name: 'O', email: 'o@example.com', password: pw }));
  says(spec()); const made = await post(on, 'describe', { text: 'dog groomer' }, boss); assert.equal(made.statusCode, 200);
  const date = (n: number) => new Date(Date.now() + n * 864e5).toISOString().slice(0, 10), { cfg, data: d } = made.json();
  for (const x of d.deals) { x.due = date(x.due); x.log.forEach((l: any) => l.d = date(l.d)); } for (const x of d.orders) x.d = date(x.d); for (const x of d.invs) x.due = date(x.due); for (const x of d.events) x.day = date(x.day); for (const x of d.items) x.moves.forEach((m: any) => m.d = date(m.d));
  const w = await post(on, 'workspaces', { cfg, data: d }, boss); assert.equal(w.statusCode, 200, w.body);   // the database accepts what it built
  const link = (await post(on, `w/${w.json().id}/invite`, { email: 'm@example.com', role: cfg.roles[1].id, admin: false }, boss)).json().link.split('#link=')[1];
  const member = jar(await post(on, 'link/accept', { token: link, name: 'M', password: pw })); says(); assert.equal((await post(on, 'describe', { text: 'show me invoices', cfg }, member)).statusCode, 403); assert.equal(seen.length, 0);
  says(...Array.from({ length: 12 }, spec)); const codes = []; for (let i = 0; i < 10; i++) codes.push((await post(open, 'describe', { text: 'dog groomer' })).statusCode);
  assert.deepEqual(codes, [...Array(8).fill(200), 429, 429]); await on.close(); await open.close();
});

test('builder generates a design, sends only schema for edits and protects populated fields on undo', async () => {
  const store=await openDb({});
  const app=await buildApp({db:store,appUrl:'http://localhost',setupToken:'t',nexus:nx()});
  try {
    let cookie='';
    const post=(path:string,payload:object)=>app.inject({method:'POST',url:'/api/'+path,headers:{'x-crm':'1',cookie},payload});
    const setup=await post('setup',{name:'Owner',email:'owner@example.org',token:'t',password:'correct horse battery'});
    cookie='crm='+setup.cookies[0].value;
    const field={key:'name',label:'Name',type:'text',required:true};
    const spec={name:'Fleet',accent:'#225599',layout:'top',entities:[{key:'cars',label:'Cars',view:'cards',fields:[field]}]};
    says({...spec,entities:[]},spec);
    const result=await post('apps',{prompt:'Manage my fleet'});
    assert.equal(result.statusCode,200,result.body);
    assert.equal(result.json().by.tries,2);
    const url='apps/'+result.json().id;
    const save={action:'save',revision:1,entity:'cars',cells:{name:'Private VIN'}};
    assert.equal((await post(url+'/records',save)).statusCode,200);
    const edit={pages:[{key:'cars',add:[{key:'km',label:'Distance',type:'number'}]}]};
    says(edit,edit);
    assert.equal((await post(url+'/edit',{revision:2,prompt:'Add distance'})).statusCode,200);
    assert.doesNotMatch(JSON.stringify(seen),/Private VIN/);
    assert.equal((await post(url+'/undo',{revision:3})).statusCode,200);
    assert.equal((await post(url+'/edit',{revision:4,prompt:'Add distance'})).statusCode,200);
    assert.equal((await post(url+'/records',{...save,revision:5,cells:{name:'Car B',km:0}})).statusCode,200);
    assert.equal((await post(url+'/undo',{revision:6})).statusCode,400);
    const loaded=(await app.inject({url:'/api/'+url,headers:{cookie}})).json();
    assert.equal(loaded.rows.length,2);
    assert.equal(loaded.spec.entities[0].fields[1].key,'km');
  } finally {await app.close();await store.close()}
});

test('Nexus picks a workflow in one call and later edits keep manual bindings', async()=>{
  const store=await openDb({});
  const app=await buildApp({db:store,appUrl:'http://localhost',setupToken:'t',nexus:nx()});
  try {
    let cookie='';
    const post=(path:string,payload:object)=>app.inject({method:'POST',url:'/api/'+path,headers:{'x-crm':'1',cookie},payload});
    const setup=await post('setup',{name:'Owner',email:'owner@example.org',token:'t',password:'correct horse battery'});
    cookie='crm='+setup.cookies[0].value;
    const fields=[{key:'name',label:'Name',type:'text',required:true},{key:'count',label:'On hand',type:'number',min:0}];
    const ui={quantity:'count',views:['table'],addLabel:'Receive goods'};
    const spec={name:'Parts',accent:'#225599',layout:'top',theme:'compact',start:'parts',entities:[{key:'parts',label:'Parts',view:'stock',fields,ui}]};
    says(spec);
    const created=await post('apps',{prompt:'Track inventory of parts'});
    assert.equal(created.statusCode,200,created.body);
    assert.equal(seen.length,1);
    assert.match(seen[0].messages[0].content,/Inventory \{/);
    assert.doesNotMatch(seen[0].messages[0].content,/Appointments \{/);
    const path='apps/'+created.json().id;
    const manual=await post(path+'/edit',{revision:1,customize:{pages:[{key:'parts',ui:{...ui,open:'profile'}}]}});
    assert.equal(manual.statusCode,200,manual.body);
    assert.equal(seen.length,1);
    says({pages:[{key:'parts',ui:{addLabel:'Add part'}}]});
    const edited=await post(path+'/edit',{revision:2,prompt:'Change creation button to Add part'});
    assert.equal(edited.statusCode,200,edited.body);
    assert.equal(seen.length,1);
    const promptContract=seen[0].messages[0].content.split('\n').at(-1);
    assert.ok(promptContract.length<JSON.stringify(seen[0].response_format.json_schema.schema).length);
    assert.ok(JSON.parse(promptContract).$defs);
    const loaded=(await app.inject({url:'/api/'+path,headers:{cookie}})).json();
    assert.deepEqual(loaded.spec.entities[0].ui,{...ui,open:'profile',addLabel:'Add part'});
  } finally {await app.close();await store.close()}
});
