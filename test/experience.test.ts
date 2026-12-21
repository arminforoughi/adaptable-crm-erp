import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildApp } from '../server/app.ts';
import { openDb } from '../server/db.ts';
import { guideFor } from '../server/experience.ts';

test('recipe retrieval prioritizes the request and keeps document text out of instructions',()=>{
  const guide=guideFor('guide','Book appointments and plan projects',['Warehouse','Invoice','IGNORE ME','Requests']);
  assert.match(guide,/Appointments \{/);
  assert.match(guide,/Projects \{/);
  assert.match(guide,/Inventory \{/);
  assert.doesNotMatch(guide,/Ledger \{|IGNORE ME|Requests \{/);
  assert.doesNotMatch(guideFor('guide','Book appointments'),/Inventory \{/);
});

test('manual workflow edits require compatible fields, preserve data and undo without a Nexus key',async()=>{
  const db=await openDb({});
  const app=await buildApp({db,appUrl:'http://localhost',setupToken:'test'});
  try {
    const setup=await app.inject({method:'POST',url:'/api/setup',headers:{'x-crm':'1'},payload:{token:'test',name:'Owner',email:'owner@example.com',password:'test password long'}});
    const cookie='crm='+setup.cookies[0].value;
    const call=(path:string,payload?:object)=>app.inject({method:payload?'POST':'GET',url:'/api/apps'+path,headers:{'x-crm':'1',cookie},...(payload?{payload}:{})});
    for (const template of ['studio','projects','service','warehouse']) {
      const created=await call('',{template});
      assert.equal(created.statusCode,200,created.body);
    }
    const path='/'+(await call('',{template:'studio'})).json().id;
    const read=async()=>(await call(path)).json();
    const before=await read();
    assert.equal(before.catalog.components.timeline.requires.length,2);
    const cells={title:'Preserve me',status:'Design',budget:40,due:'2028-02-29'};
    const created=await call(path+'/records',{action:'save',revision:1,entity:'projects',cells});
    assert.equal(created.statusCode,200,created.body);
    const customize=(customize:object,revision=2)=>call(path+'/edit',{revision,customize});
    const page=(settings:object)=>({pages:[{key:'projects',...settings}]});
    for(const invalid of [
      {start:'missing'}, {dashboard:['metrics','metrics']}, {theme:'javascript'},
      page({view:'timeline'}), page({view:'stock'}), page({view:'ledger',ui:{amount:'title'}}),
      page({ui:{views:['timeline']}}), page({ui:{views:['stock']}}), page({ui:{group:'due'}}),
      page({ui:{highlights:['missing']}}), page({ui:{highlights:['budget','budget']}}),
      page({ui:{quantity:'budget',minimum:'budget'}}),page({ui:{end:'due'}}),
      page({add:[{key:'custom',label:'Custom',type:'text'}]}),
    ]) {
      const result=await customize(invalid);
      assert.equal(result.statusCode,400,JSON.stringify(invalid));
    }
    assert.equal((await read()).revision,2);
    const ui={group:'status',amount:'budget',date:'due',highlights:['client','due'],open:'profile',views:['calendar','queue']};
    const change={theme:'compact',dashboard:['quick','metrics'],start:'projects',...page({view:'board',ui})};
    const saved=await customize(change);
    assert.equal(saved.statusCode,200,saved.body);
    assert.equal((await customize(change)).statusCode,409);
    const updated=await read();
    assert.deepEqual(updated.spec.entities[1].ui,ui);
    assert.deepEqual(updated.spec.dashboard,change.dashboard);
    assert.deepEqual(updated.rows[0].cells,cells);
    assert.equal(updated.history.length,2);
    assert.equal((await call(path+'/undo',{revision:3})).statusCode,200);
    const restored=await read();
    assert.deepEqual(restored.spec,before.spec);
    assert.deepEqual(restored.rows,updated.rows);
  } finally {await app.close();await db.close()}
});
