// Real Chromium extraction plus the file-only composer flow. No AI credits are used.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openDb } from '../server/db.ts';
import { buildApp } from '../server/app.ts';
import { flatFileBuild } from '../server/file-build.ts';
import { csvFixtures, pdfFixtures, mockPdf } from '../test/file-fixtures.ts';

const chromePath = process.env.CHROME_BIN || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
if (!existsSync(chromePath)) throw Error('Set CHROME_BIN to a Chromium/Chrome executable to run the file browser tests.');
const ai = createServer((req, res) => {
  let raw = '';req.on('data', chunk => raw += chunk).on('end', () => {
    try {
      const request = JSON.parse(raw), context = JSON.parse(request.messages[1].content);
      const docs = context.documents.map(d => ({ ...d, sheets: d.sheets?.map(s => ({ ...s, rows: s.examples })) }));
      const flat = flatFileBuild(docs, false);
      const output = { spec: flat.spec, mappings: docs.flatMap((d, document) => d.sheets.map((s, sheet) => ({ document, sheet, entity: `file_${document}_${sheet}`, fields: s.headers.map((_, column) => ({ field: `column_${column}`, column })) }))), records: [], warnings: [] };
      if (context.design) {
        delete output.spec;
        output.patch={pages:[{key:context.design.entities[0].key,view:'calendar',add:[{key:'due',label:'Due',type:'date'}]}]};
        if (!context.importData) output.mappings=[];
      }
      res.setHeader('content-type', 'application/json');res.end(JSON.stringify({ model: 'mock', choices: [{ message: { content: JSON.stringify(output) } }] }));
    } catch (e) { res.statusCode = 500;res.end(String(e)); }
  });
});
await new Promise(resolve => ai.listen(0, '127.0.0.1', resolve));
const db = await openDb({}), app = await buildApp({ db, appUrl: 'http://localhost', setupToken: 'test', nexus: { key: 'mock', url: `http://127.0.0.1:${ai.address().port}` } });
await app.listen({ port: 0, host: '127.0.0.1' });
const chrome = spawn(chromePath, ['--headless=new', '--no-sandbox', '--disable-gpu', '--remote-debugging-port=0', '--user-data-dir=' + join(process.env.OPENCODE_TEMP || tmpdir(), `tellbase-files-${process.pid}`), 'about:blank']);
let socket;
try {
  const endpoint = await new Promise((resolve, reject) => {
    chrome.on('error', reject);chrome.on('exit', code => reject(Error('Chrome exited: ' + code)));
    chrome.stderr.on('data', data => { const match = String(data).match(/DevTools listening on (ws:\/\/\S+)/);if (match) resolve(match[1]); });
  });
  socket = new WebSocket(endpoint);await new Promise(resolve => socket.onopen = resolve);
  let next = 0;const pending = new Map(), events = new Set();
  socket.onmessage = event => {
    const message = JSON.parse(event.data);
    if (message.id) { const callback = pending.get(message.id);pending.delete(message.id);callback(message); }
    else for (const callback of events) callback(message);
  };
  const send = (method, params = {}, sessionId) => new Promise((resolve, reject) => {
    const id = ++next;pending.set(id, message => message.error ? reject(Error(JSON.stringify(message.error))) : resolve(message.result));
    socket.send(JSON.stringify({ id, method, params, sessionId }));
  });
  const { targetId } = await send('Target.createTarget', { url: 'about:blank' });
  const { sessionId } = await send('Target.attachToTarget', { targetId, flatten: true });
  await send('Page.enable', {}, sessionId);
  const load = () => new Promise(resolve => { const callback = message => { if (message.method === 'Page.loadEventFired') { events.delete(callback);resolve(); } };events.add(callback); });
  const loaded = load();await send('Page.navigate', { url: `http://127.0.0.1:${app.server.address().port}` }, sessionId);await loaded;
  const evaluate = async expression => {
    const result = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true }, sessionId);
    if (result.exceptionDetails) throw Error(result.exceptionDetails.exception?.description || JSON.stringify(result.exceptionDetails));
    return result.result.value;
  };
  const pdfs = pdfFixtures.map(f => ({ ...f, data: Buffer.from(mockPdf(f.pages)).toString('base64') }));
  const invalid = [
    { name: 'scanned.pdf', data: Buffer.from(mockPdf([[]])).toString('base64'), message: 'OCR' },
    { name: 'corrupt.pdf', data: Buffer.from('not a PDF').toString('base64'), message: 'readable PDF' },
    { name: 'too-many-pages.pdf', data: Buffer.from(mockPdf(Array.from({ length: 31 }, () => ['Customer: Ada']))).toString('base64'), message: '30 pages' },
    { name: 'duplicate.csv', text: 'Name,Name\nAda,Lee', message: 'distinct' },
    { name: 'empty.csv', text: '', message: 'column headers' },
    { name: 'bad-quotes.csv', text: 'Name,Notes\nAda,"unterminated', message: 'invalid CSV' },
    { name: 'extra-cells.csv', text: 'Name,Code\nAda,C01,extra', message: 'extra columns' },
    { name: 'too-many-rows.csv', text: 'Name\n' + Array.from({ length: 1001 }, (_, i) => 'Row ' + i).join('\n'), message: 'too many rows' },
  ];
  const extraction = await evaluate(`(async()=>{
    const {extractDocument}=await import('/documents.bundle.js');const results=[];
    const bytes=s=>Uint8Array.from(atob(s),c=>c.charCodeAt(0));
    for(const fixture of ${JSON.stringify(csvFixtures)}){const d=await extractDocument(new File([fixture.text],fixture.name));if(d.sheets[0].rows.length!==fixture.count)throw Error(fixture.name+': incorrect row count');results.push(fixture.name)}
    for(const fixture of ${JSON.stringify(pdfs)}){const d=await extractDocument(new File([bytes(fixture.data)],fixture.name));if(!d.text.includes(fixture.pages[0][0]))throw Error(fixture.name+': text lost');if(!d.text.includes('[Page '+fixture.pages.length+']'))throw Error(fixture.name+': missing page');results.push(fixture.name)}
    for(const fixture of ${JSON.stringify(invalid)}){let failed=false;try{await extractDocument(new File([fixture.data?bytes(fixture.data):fixture.text],fixture.name))}catch(e){if(!e.message.includes(fixture.message))throw Error(fixture.name+': '+e.message);failed=true}if(!failed)throw Error(fixture.name+': invalid file accepted');results.push(fixture.name+' rejected')}
    let rejected=false;try{await extractDocument(new File([new Uint8Array(5*1024*1024+1)],'large.csv'))}catch(e){rejected=e.message.includes('5 MB')}if(!rejected)throw Error('Oversized file accepted');results.push('large.csv rejected');return results;
  })()`);
  console.log(`Browser extraction: ${extraction.length} fixtures passed.`);
  // Exercise browser UI without recording audio or calling a speech service.
  await evaluate(`(async()=>{
    let session;
    window.SpeechRecognition=class {
      start(){session=this;this.onstart()}
      stop(){this.onend()}
      abort(){this.aborted=true;this.onend()}
      say(...parts){this.onresult({results:parts.map(transcript=>[{transcript}])})}
    };
    await home();
    const mic=document.querySelector('#dictate'), field=document.querySelector('.composer textarea');
    field.value='Build';
    mic.click();
    if(!session.interimResults||!session.continuous||mic.getAttribute('aria-pressed')!=='true')throw Error('Dictation did not start');
    session.say('a store');
    if(field.value!=='Build a store')throw Error('No live transcript');
    session.say('a studio',' calendar');
    if(field.value!=='Build a studio calendar')throw Error('Interim speech was duplicated');
    mic.click();
    session.say('late');
    if(field.value!=='Build a studio calendar'||mic.getAttribute('aria-pressed')!=='false')throw Error('Stop lost the draft');
    mic.click();
    session.say('with tasks');
    field.value+='!';
    field.dispatchEvent(new Event('input'));
    session.say('late');
    if(!session.aborted||field.value!=='Build a studio calendar with tasks!')throw Error('Typing was overwritten');
    mic.click();
    session.onerror({error:'not-allowed'});session.onend();
    if(!document.querySelector('#voice-status').textContent.includes('Allow microphone'))throw Error('Missing permission guidance');
    field.value='x'.repeat(1497);
    mic.click();session.say('more than fits');
    if(field.value.length!==1500||!session.aborted)throw Error('Voice input ignored prompt length');
    field.value='';
    mic.click();
    document.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape'}));
    if(!session.aborted)throw Error('Escape did not stop dictation');
    return true;
  })()`);
  for(const width of [320,375,768,1366]) {
    await send('Emulation.setDeviceMetricsOverride',{width,height:800,deviceScaleFactor:1,mobile:false},sessionId);
    const aligned=await evaluate(`(()=>{
      const box=selector=>document.querySelector(selector).getBoundingClientRect();
      const plus=box('#data-menu summary'), icon=box('#data-menu svg'), mic=box('#dictate'), build=box('.composer [type=submit]');
      const centerY=r=>r.top+r.height/2;
      return Math.abs(centerY(plus)-centerY(icon))<1 && Math.abs(plus.left+plus.width/2-icon.left-icon.width/2)<1 &&
        Math.abs(centerY(plus)-centerY(build))<1 && Math.abs(centerY(mic)-centerY(build))<1 &&
        mic.right<build.left && build.right<=box('.composer').right && box('#ideas').right<=mic.left;
    })()`);
    assert.ok(aligned,'Composer alignment at '+width+'px');
  }
  console.log('Browser composer: alignment and simulated live voice input passed.');
  const ui = await evaluate(`(async()=>{
    const waitFor=selector=>new Promise(resolve=>{if(document.querySelector(selector))return resolve();const observer=new MutationObserver(()=>{if(document.querySelector(selector)){observer.disconnect();resolve()}});observer.observe(document.querySelector('#root'),{childList:true,subtree:true})});
    await waitFor('.composer');const transfer=new DataTransfer();transfer.items.add(new File(['Name,Email\\nAda,ada@example.com\\nLee,lee@example.com'],'contacts.csv'));const input=document.querySelector('#document-input');input.files=transfer.files;await input.onchange({target:input});
    if(document.querySelector('textarea').required||!document.querySelector('.composer').checkValidity())throw Error('File-only form still requires a prompt');
    const original=startAuth;startAuth=async()=>{};workos=true;await login(null,'sign-in','create');startAuth=original;
    if(JSON.parse(sessionStorage.getItem('builder-options')).documents.length!==1)throw Error('File-only sign-in loses attachments');
    await api('setup',{token:'test',name:'Owner',email:'owner@example.com',password:'test password long'});profile=await api('me');workos=false;history.replaceState(null,'','/#authenticated');await home();await waitFor('#inline form');
    if(!document.querySelector('#inline').textContent.includes('2 records ready to save'))throw Error('File-only build did not reach preview');
    if(document.querySelector('textarea').value!=='')throw Error('Unexpected prompt was required');
    return {optionalPrompt:true,signInPreserved:true,automaticPreview:true};
  })()`);
  assert.deepEqual(ui, { optionalPrompt: true, signInPreserved: true, automaticPreview: true });
  const nextPage = load();await evaluate(`document.querySelector('#inline form').requestSubmit();true`);await nextPage;
  const saved = await evaluate(`(async()=>{const id=location.pathname.split('/')[2];const a=await api('apps/'+id);if(a.rows.length!==2)throw Error('Rows were not saved');return {path:location.pathname,rows:a.rows.length}})()`);
  await evaluate(`(async()=>{
    const wait=async condition=>{
      for(let i=0;i<100;i++){
        if(condition())return;
        await new Promise(resolve=>setTimeout(resolve,50));
      }
      throw Error(document.querySelector('#inline .error')?.textContent||'Dashboard or save failed');
    };
    await wait(()=>document.querySelector('[data-collection] strong')?.textContent==='2');
    document.querySelector('[data-collection]').click();
    const edit=()=>document.querySelector('.scroll [data-id]').click();
    edit();
    const files=new DataTransfer();
    files.items.add(new File(['abc'],'notes.txt'));
    document.querySelector('#attachment').files=files.files;
    document.querySelector('#inline form').requestSubmit();
    await wait(()=>!document.querySelector('#inline')&&app.files.length===1);
    edit();
    if(!document.querySelector('[data-download]').textContent.includes('notes.txt'))throw Error('Missing attachment');
    document.querySelector('[data-remove]').checked=true;
    document.querySelector('#inline form').requestSubmit();
    await wait(()=>!document.querySelector('#inline')&&!app.files.length);
    const upload=new DataTransfer();
    upload.items.add(new File(['Name,Due\\nAda,2026-03-12'],'dates.csv'));
    const input=document.querySelector('#document-input');
    input.files=upload.files;
    await input.onchange({target:input});
    document.querySelector('.composer').requestSubmit();
    await wait(()=>document.querySelector('#inline form'));
    if(app.spec.entities[0].view==='calendar')throw Error('Preview changed design');
    document.querySelector('#inline form').requestSubmit();
    await wait(()=>document.querySelector('.month-grid'));
    if(app.rows.length!==2)throw Error('Design-only upload imported data');
    document.querySelector('[data-month="1"]').click();
    const day=document.querySelector('[data-day]').dataset.day;
    document.querySelector('[data-day]').click();
    document.querySelector('[data-schedule]').click();
    if(document.querySelector('[name=due]').value!==day)throw Error('Missing calendar date');
    document.querySelector('#back-section').click();
    const entity=app.spec.entities[0];
    entity.fields.push({key:'stage',label:'Stage',type:'select',options:['Open','Done']},
      {key:'amount',label:'Budget',type:'number',aggregate:'sum'},
      {key:'rating',label:'Rating',type:'number',aggregate:'average'});
    Object.assign(app.rows[0].cells,{stage:'Open',amount:125,rating:0});
    Object.assign(app.rows[1].cells,{stage:'Done',amount:75,rating:4});
    app.rows.push({id:'example',entity:entity.key,cells:{[entity.fields[0].key]:'Other'}});
    document.querySelector('nav button').click();
    const metrics=[...document.querySelectorAll('.insights article strong')].map(el=>el.textContent);
    if(metrics.join()!=='200,2')throw Error('Incorrect dashboard totals or averages: '+metrics);
    document.querySelector('[data-collection]').click();
    document.querySelector('[data-mode=board]').click();
    if(document.querySelectorAll('.workflow section').length!==3||document.querySelectorAll('.workflow [data-id]').length!==3)throw Error('Board dropped a record');
    document.querySelector('[data-lane=Done]').click();
    if(document.querySelector('[name=stage]').value!=='Done')throw Error('Missing board default');
    document.querySelector('#back-section').click();
    const filter=document.querySelector('[data-filter]');
    filter.value='Done';filter.onchange();
    document.querySelector('[data-mode=cards]').click();
    if(document.querySelectorAll('.scroll [data-id]').length!==1)throw Error('Filter lost');
    document.querySelector('#reset-search').click();
    document.querySelector('[data-mode=board]').click();
    const search=document.querySelector('.content input[type=search]');
    search.value='Other';
    search.dispatchEvent(new Event('input'));
    if(document.querySelectorAll('.workflow [data-id]').length!==1)throw Error('Board search failed');
    return true;
  })()`);
  assert.equal(saved.rows, 2);console.log('Browser file-only flow: sign-in, preview, confirmation, dashboard metrics, board search and record attachments passed.');
  // Use real template creation and record writes. No model should be involved.
  const navigate=async path=>{
    const loaded=load();
    await send('Page.navigate',{url:'http://127.0.0.1:'+app.server.address().port+path},sessionId);
    await loaded;
    await evaluate(`(async()=>{
      window.until=async check=>{
        for(let i=0;i<150;i++){
          if(check())return;
          await new Promise(resolve=>setTimeout(resolve,30));
        }
        throw Error('Timeout: '+check+' '+document.body.innerText.slice(0,900));
      };
      await until(()=>document.querySelector('nav'));
      window.clickControl=selector=>{
        const button=document.querySelector(selector);
        if(!button)throw Error('Missing '+selector);
        button.click();
      };
      window.createRow=async (cells,selector='#new')=>{
        const revision=app.revision;
        if(selector)clickControl(selector);
        const form=document.querySelector('#inline form');
        for(const [field,value] of Object.entries(cells))form.elements.namedItem(field).value=value;
        form.requestSubmit();
        await until(()=>app.revision>revision);
      };
      return true;
    })()`);
  };
  const template = async name=>{
    const newId=await evaluate(`api('apps',{template:'${name}'}).then(data=>data.id)`);
    await navigate('/builder/'+newId);
    return newId;
  };
  const warehouse=await template('warehouse');
  await evaluate(`(async()=>{
    await createRow({name:'Paper',on_hand:2,reorder:2});
    await createRow({name:'Pens',on_hand:14,reorder:3});
    clickControl('[data-low]');
    if(document.querySelectorAll('[data-id]').length!==1)throw Error('Reorder filter failed');
    clickControl('[data-step="1"]');
    await until(()=>app.revision===4);
    if(document.querySelector('[data-id]') || app.rows.find(r=>r.cells.name==='Paper').cells.on_hand!==3)throw Error('Stock change failed');
    clickControl('#reset-search');
    clickControl('#customize');
    const form=document.querySelector('#inline form');
    form.elements.namedItem('view').value='cards';
    form.elements.namedItem('theme').value='editorial';
    form.elements.namedItem('start').value='suppliers';
    form.elements.namedItem('addLabel').value='Receive product';
    clickControl('[name=block][value=metrics]');
    clickControl('#block-list [data-move="1"]');
    form.requestSubmit();
    await until(()=>app.revision===5);
    if(app.spec.dashboard.includes('metrics') || !document.querySelector('.theme-editorial .card') || !document.querySelector('#new').textContent.includes('Receive product'))throw Error('Manual edit failed');
    clickControl('[data-key=suppliers]');
    await createRow({name:'Mill'});
    clickControl('.card');
    clickControl('[data-related]');
    if(!document.querySelector('[name=supplier]').value)throw Error('New stock item was not linked to supplier');
    await createRow({name:'Books',on_hand:5,reorder:8},null);
    clickControl('.card');
    if(!document.querySelector('.related-list').textContent.includes('Books'))throw Error('No related item');
    clickControl('.related-list [data-related]');
    clickControl('#edit-profile');
    if(document.querySelector('[name=name]').value!=='Books')throw Error('Profile link not followed');
    clickControl('nav button');
    clickControl('[data-reorder]');
    if(!document.querySelector('.stock-list').textContent.includes('Books'))throw Error('Dashboard alert failed');
    clickControl('[data-key=purchases]');
    await createRow({po:'first',total:20});
    await createRow({po:'second',total:10});
    if(!document.querySelector('.summary-strip').textContent.includes('30'))throw Error('Incorrect ledger total');
    const search=document.querySelector('.record-tools input');
    search.value='second';search.oninput();
    if(!document.querySelector('.summary-strip strong').textContent.includes('10'))throw Error('Ledger total ignored search');
    return true;
  })()`);
  await navigate('/app/'+warehouse);
  assert.equal(await evaluate("page==='suppliers' && !document.querySelector('#customize') && app.rows.length===6"),true);
  await template('projects');
  await evaluate(`(async()=>{
    await createRow({name:'Station',start:'2028-02-28',finish:'2028-03-01'});
    await createRow({name:'Park',start:'2028-02-29',finish:'2028-02-29'});
    const width=parseFloat(document.querySelectorAll('.track span')[1].style.width);
    if(Math.abs(width-100/3)>0.01) throw Error('Timeline leap day failed');
    clickControl('[data-key=tasks]');
    await createRow({name:'Draw',hours:8,stage:'Ready'});
    const card=document.querySelector('[data-drag]'),lane=document.querySelector('[data-drop=Done]');
    const transfer=new DataTransfer();
    for(const [element,event] of [[card,'dragstart'],[lane,'dragover'],[lane,'drop']])
      element.dispatchEvent(new DragEvent(event,{dataTransfer:transfer,bubbles:true,cancelable:true}));
    await until(()=>app.revision===5);
    if(!document.querySelector('[data-drop=Done] h3').textContent.includes('8'))throw Error('Lane totals stale');
    return true;
  })()`);
  await template('service');
  await evaluate(`(async()=>{
    clickControl('[data-key=requests]');
    await createRow({subject:'Water leak',priority:'Urgent',state:'Pending'});
    clickControl('[data-choice="0"]');
    const select=document.querySelector('[data-stage]');
    select.value='Approved';select.onchange();
    await until(()=>app.revision===3);
    if(app.rows[0].cells.state!=='Approved' || app.rows[0].cells.priority!=='Urgent')throw Error('Wrong stage field changed');
    clickControl('[data-choice="1"]');
    if(!document.querySelector('[data-id]'))throw Error('Queue grouping failed');
    return true;
  })()`);
  console.log('Browser workflows: customization, profiles, reorder alerts, ledger filters, timeline, board moves and triage passed.');
} finally {
  socket?.close();chrome.kill();await app.close();await db.close();ai.closeAllConnections();await new Promise(resolve => ai.close(() => resolve()));
}
