import {test} from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync,readdirSync} from 'node:fs';
import {database} from '../cloudflare/sqlite.ts';
import {router} from '../cloudflare/router.ts';
import {workosConfig} from '../server/workos.ts';

test('Worker router and SQLite support sign-in, private apps, linked CRUD and rollback', async () => {
  const sqlite = new DatabaseSync(':memory:');
  sqlite.exec('PRAGMA foreign_keys=ON');
  const storage = {
    sql: {exec(statement:string, ...values:(string|number|null)[]) {
      if (!values.length && !/^\s*(select|with)\b/i.test(statement)) {
        sqlite.exec(statement); return {toArray:()=>[]};
      }
      const rows=sqlite.prepare(statement).all(...values);
      return {toArray:()=>rows};
    }},
    transactionSync<T>(fn:()=>T) {
      sqlite.exec('BEGIN');
      try { const result=fn();sqlite.exec('COMMIT');return result; }
      catch(e) { sqlite.exec('ROLLBACK');throw e; }
    },
    async transaction<T>(fn:()=>Promise<T>) {
      sqlite.exec('BEGIN');
      try { const result=await fn();sqlite.exec('COMMIT');return result; }
      catch(e) { sqlite.exec('ROLLBACK');throw e; }
    },
  } as unknown as Parameters<typeof database>[0];
  const files=['index.html','web/builder.html','web/builder.js','web/experience.js','web/live.js','web/documents.bundle.js','web/pdf.worker.mjs','web/hills.jpg','web/og.jpg','web/tellbase-icon.svg','ai/instructions/create.md','ai/instructions/edit.md','ai/instructions/seed.md','ai/instructions/files.md','ai/examples/studio.json','ai/examples/service.json','ai/examples/warehouse.json','ai/examples/projects.json',...readdirSync(new URL('../migrations/',import.meta.url)).filter(n=>n.endsWith('.sql')).map(n=>'migrations/'+n)];
  const assets=Object.fromEntries(files.map(p=>[p,readFileSync(new URL('../'+p,import.meta.url),/\.(jpg|png)$/.test(p)?'base64':'utf8')]));
  const db=database(storage,assets);
  database(storage,assets); // Migrations are safe on restart.
  const config=workosConfig({WORKOS_CLIENT_ID:'client_test',WORKOS_API_KEY:'sk_test',WORKOS_COOKIE_PASSWORD:'s'.repeat(32),WORKOS_OWNER_EMAIL:'owner@example.com'})!;
  const user={id:'workos_test',email:'member@example.com',emailVerified:true,firstName:'Test'};
  Object.assign(config.kit,{
    authenticateWithCode:async()=>({user,sealedSession:'member'}),
    loadSealedSession:()=>({authenticate:async()=>({authenticated:true,user}),getLogoutUrl:async()=>'/'}),
  });
  const fetch=await router({assets,db,workos:config,appUrl:'https://tellbase.app',setupToken:''});
  let cookie='';
  const call=(path:string,body?:object)=>fetch(new Request('https://tellbase.app'+path,{method:body?'POST':'GET',headers:{cookie,'content-type':'application/json','x-crm':'1'},body:body?JSON.stringify(body):undefined}));
  try {
    assert.equal((await call('/health')).status,200);
    assert.equal((await call('/api/me')).status,401);
    assert.equal((await call('/auth/start',{to:'//evil.example'})).status,400);
    const start=await call('/auth/start',{screenHint:'sign-up'});
    cookie=start.headers.getSetCookie()[0].split(';')[0];
    const url=new URL((await start.json() as {url:string}).url);
    const signed=await call('/auth/callback?code=test&state='+url.searchParams.get('state'));
    assert.equal(signed.status,302);
    assert.equal(signed.headers.get('location'),'/#authenticated');
    cookie=signed.headers.getSetCookie().find(c=>c.startsWith('__Host-authkit='))!.split(';')[0];
    const me=await (await call('/api/me')).json() as {user:{studio:boolean}};
    assert.equal(me.user.studio,false);
    const created=await call('/api/apps',{template:'studio'});
    assert.equal(created.status,200,await created.clone().text());
    const {id}=await created.json() as {id:string};
    assert.match(await (await call('/builder/'+id)).text(),/src="\/experience.js"/);
    assert.match(await (await call('/experience.js')).text(),/function customize/);
    const stock=await call('/api/apps',{template:'warehouse'});
    assert.equal(stock.status,200,await stock.clone().text());
    const path='/api/apps/'+id;
    const write=async(body:object,status=200)=>{
      const r=await call(path+'/records',body);assert.equal(r.status,status,await r.text());
    };
    await write({action:'save',revision:1,entity:'clients',cells:{name:'Ada',email:'ada@example.com'}});
    const read=async()=>await (await call(path)).json() as {revision:number;rows:{id:string;entity:string;cells:Record<string,unknown>}[]};
    const client=(await read()).rows[0].id;
    await write({action:'save',revision:2,entity:'clients',cells:{name:'Duplicate',email:'ada@example.com'}},400);
    assert.equal((await read()).revision,2);
    await write({action:'save',revision:2,entity:'projects',cells:{title:'Project',client,budget:10}});
    await write({action:'delete',revision:3,id:client},409);
    assert.equal((await read()).rows.length,2);
    await assert.rejects(db.tx(async q=>{await q('update users set name=$1 where workos_id=$2',['Changed',user.id]);throw Error('Refuse')}));
    assert.equal((await db.q('select name from users where workos_id=$1',[user.id]))[0].name,'Test');
    const [{id:uid}]=await db.q('select id from users where workos_id=$1',[user.id]);
    await db.q('insert into ai_usage(user_id,day,n) values($1,$2,40)',[uid,new Date().toISOString().slice(0,10)]);
    assert.equal((await call('/api/apps',{prompt:'Build a dealership app'})).status,429);
    assert.equal((await db.q('select n from ai_usage where user_id=$1',['@global'])).length,0);
    const customized=await call(path+'/edit',{revision:3,customize:{theme:'bold',pages:[{key:'projects',view:'board',ui:{group:'status',amount:'budget'}}]}});
    assert.equal(customized.status,200,await customized.clone().text());
    assert.equal((await read()).rows.length,2);
    assert.equal((await call(path+'/undo',{revision:4})).status,200);
    // The original CRM still uses these shared handlers and storage.
    user.email=config.owner;
    await db.q('update users set email=$1,studio=true where id=$2',[user.email,uid]);
    const today=new Date().toISOString().slice(0,10);
    const cfg={name:'CRM reference',loc:'en-US',cur:'USD',lineTotal:true,th:{ac:'#112233',nav:'side',fill:'brand',font:'Figtree',r:8,den:'regular'},dealView:'board',sched:'people',w:Object.fromEntries(['deal','contact','order','item','invoice','event'].map(k=>[k,[k,k+'s']])),mods:['home','deals','contacts','schedule','orders','stock','invoices'],roles:[{id:'all',n:'All',hide:[]}],people:['Ann'],res:['Van'],stages:[{id:'s0',name:'New',won:false},{id:'s1',name:'Won',won:true}],fields:[],home:[]};
    const data={contacts:[{id:'c1',name:'Cora',org:'',city:'Bath',phone:'555',tag:''}],items:[{id:'i1',name:'Beans',min:5,price:10.5,sup:'Roaster',inc:0,moves:[{d:today,q:10,w:'Opening'}]}],deals:[{id:'d1',title:'Cafe',c:'c1',value:0,stage:'s0',owner:'Ann',due:today,f:{},lines:[{i:'i1',q:6}],log:[]}],orders:[],invs:[],events:[]};
    const workspace=await call('/api/workspaces',{cfg,data});
    assert.equal(workspace.status,200,await workspace.clone().text());
    const {id:wid}=await workspace.json() as {id:string};
    assert.equal((await call('/api/w/'+wid)).status,200);
    for(const [name,body] of [['order',{id:'d1',newId:'o1',today}],['complete',{id:'o1',today}],['invoice',{id:'o1',newId:'v1',today}],['pay',{id:'v1',today}]] as const){
      const r=await call('/api/w/'+wid+'/act/'+name,body);
      assert.equal(r.status,200,await r.text());
    }
    user.id='another_account';
    assert.equal((await call(path)).status,401);
    assert.equal((await call('/api/logout',{})).status,200);
  } finally {sqlite.close();}
});
