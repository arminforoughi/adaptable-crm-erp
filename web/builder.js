const $ = (s) => document.querySelector(s),
  root = $('#root');
const landingContent = $('#landing-content')?.innerHTML || '';
$('#landing-content')?.remove();
const esc = (v) =>
  String(v ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('"', '&quot;')
    .replaceAll('>', '&gt;');
const [, mode, id] = location.pathname.split('/');
const setup = location.hash.match(/^#setup=([\w-]+)$/)?.[1];
if (setup) history.replaceState(null, '', '/');
const logo =
  '<a class="brand" href="/"><svg viewBox="0 0 32 32" fill="currentColor"><path d="M1 10 17 2l14 7-16 8zM1 16l5-2.5 9 4.5 11-5.5 5 2.5-16 8zM1 22l5-2.5 9 4.5 11-5.5 5 2.5-16 8z"/></svg>Tellbase</a>';
const headlines = [
  'What will you <em>build?</em>',
  'Build an app for <em>your business.</em>',
  'Turn your idea into <em>a working app.</em>',
  'Create software that fits <em>your work.</em>',
  'Describe the app <em>you need.</em>',
  'Bring your business data <em>together.</em>',
  'Build a better way to <em>manage your business.</em>',
  'Create your app with <em>a simple prompt.</em>',
  'Make everyday work <em>easier.</em>',
  'Start building <em>your app.</em>',
];
// Pick independently once per document visit, not on sign-in or home re-renders.
const heroVariant = {
  headline: headlines[Math.floor(Math.random() * headlines.length)],
  background: `/art/hero-${String(1 + Math.floor(Math.random() * 10)).padStart(2, '0')}.svg`,
};
let workos, profile, ready, needsSetup, app, page, view;
let buildDocuments = [];
function buildOptions() {
  return { seedData: !!$('#seed-data')?.checked, importData: $('#import-data')?.value !== 'structure', documents: buildDocuments };
}
function showDocuments() {
  const list = $('#build-files');
  if (!list) return;
  list.innerHTML = buildDocuments.map((d, i) => `<div class="row between"><span>${esc(d.name)} · ${d.sheets ? d.sheets.reduce((n,s)=>n+s.rows.length,0) + ' rows' : 'PDF text'}</span><button type="button" data-remove-file="${i}" aria-label="Remove ${esc(d.name)}">Remove</button></div>`).join('');
  list.querySelectorAll('[data-remove-file]').forEach(b => b.onclick = () => { buildDocuments.splice(Number(b.dataset.removeFile), 1); showDocuments(); });
  $('#file-options').hidden = !buildDocuments.length;
  const textarea = $('.composer textarea');
  textarea.required = !buildDocuments.length;
  // With attachments the brief is optional, including a short hint such as "CRM".
  if (buildDocuments.length) textarea.removeAttribute('minlength');
  else textarea.minLength = 3;
  if (!$('#seed-data')) {
    textarea.placeholder = buildDocuments.length ? 'How should these files change your app? (optional)' : 'What would you like to change?';
    $('.composer [type=submit]').textContent = buildDocuments.length ? 'Review update →' : 'Update app ↑';
    return;
  }
  const importing = buildDocuments.length && $('#import-data').value === 'import';
  $('#seed-data').disabled = !!importing;
  if (importing) $('#seed-data').checked = false;
  textarea.placeholder = buildDocuments.length ? 'Add instructions (optional)—we can infer your app from these files.' : 'Describe your business and what you want to manage…';
  $('#sample-help').textContent = importing ? 'Sample data is off while importing your records.' : 'Fictional records for early testing.';
  $('#data-status').textContent = buildDocuments.length ? `${buildDocuments.length} file${buildDocuments.length === 1 ? '' : 's'}` : $('#seed-data').checked ? 'Sample data' : '';
}
document.addEventListener('click', event => {
  const menu = $('#data-menu');
  if (menu && !menu.contains(event.target)) menu.open = false;
});
document.addEventListener('keydown', event => {
  const menu = $('#data-menu');
  if (event.key === 'Escape' && menu?.open) { menu.open = false; menu.querySelector('summary').focus(); }
});
async function api(path, body) {
  const r = await fetch(
    '/api/' + path,
    body
      ? {
          method: 'POST',
          headers: { 'x-crm': '1', 'content-type': 'application/json' },
          body: JSON.stringify(body),
        }
      : {},
  );
  const data = await r.json();
  if (path === 'me' && r.status === 401) {
    workos = data.workos;
    needsSetup = data.setup;
    return null;
  }
  if (!r.ok) throw Error(data.error || 'Request failed');
  return data;
}
function submit(form, busy, fn) {
  form.noValidate=true;
  form.onsubmit = async (event) => {
    event.preventDefault();
    const btn = event.submitter || form.querySelector('[type=submit]'),
      msg = form.querySelector('.error');
    if (btn.disabled) return;
    if (!btn.formNoValidate && !form.checkValidity()) {
      const invalid = form.querySelector(':invalid');
      msg.textContent = invalid.validationMessage; invalid.focus(); return;
    }
    const prev = btn.textContent;
    btn.textContent = busy;
    btn.disabled = true;
    msg.textContent = '';
    try {
      await fn(Object.fromEntries(new FormData(form)), btn.value);
    } catch (e) {
      msg.textContent = e.message;
    } finally {
      btn.textContent = prev;
      btn.disabled = false;
    }
  };
}
function closeSection(){
  $('#inline')?.remove();
}
function section(title,html){
  closeSection();
  const node=document.createElement('section')
  node.id='inline'
  node.innerHTML=`<div class="row between"><h2>${esc(title)}</h2><button type="button" id="back-section">Back</button></div>${html}`
  const target=$('.content')||$('.hero')||root
  if($('.content'))target.prepend(node);else target.append(node)
  $('#back-section').onclick=()=>{closeSection();$('textarea')?.focus()}
  node.scrollIntoView({block:'nearest'})
  node.querySelector('input, [data-example],a')?.focus()
}
function inlineForm(title, fields, action, fn, remove=false) {
  section(title,`<form>${fields}<p role="alert" class="error"></p>
    <div class="row between"><button class="primary" type="submit">${action}</button>
    ${remove?'<button type="button" class="danger" id="remove">Delete</button>':''}</div>
    <div id="delete-check" hidden><p>Permanently delete this record?</p>
    <button type="submit" value="delete" formnovalidate class="danger">Delete permanently</button>
    <button type="button" id="keep">Keep record</button></div></form>`)
  if(remove){
    $('#remove').onclick=()=>{$('#delete-check').hidden=false;$('#remove').hidden=true}
    $('#keep').onclick=()=>{$('#delete-check').hidden=true;$('#remove').hidden=false}
  }
  submit($('#inline form'),'Saving…',fn);
}
function profileLink(){return '<a class="pill" href="/profile">Profile</a>'}
function accountPage(){
  document.body.className='home'
  root.innerHTML=`<header>${logo}<a href="/">Home</a></header>
  <main class="account"><h2>Profile</h2><p>${esc(profile.user.name)}</p><p>${esc(profile.user.email)}</p>
  <div class="row between"><a href="/#apps">My apps</a><button class="primary" id="disconnect">Sign out</button></div>
  <p role="alert" class="error"></p></main>`
  $('#disconnect').onclick=async()=>{
    try{const result=await api('logout',{});sessionStorage.removeItem('builder-draft');sessionStorage.removeItem('builder-options');sessionStorage.removeItem('pending-build');location.replace(result.url||'/')}
    catch(e){$('.error').textContent=e.message}
  }
}
async function startAuth(to,screenHint){
  const response=await fetch('/auth/start',{method:'POST',headers:{'content-type':'application/json','x-crm':'1'},body:JSON.stringify({to,screenHint})})
  const result=await response.json()
  if(!response.ok)throw Error(result.error||'Sign-in is unavailable. Try again.')
  location.assign(result.url)
}
function authPage(){
  const params=new URLSearchParams(location.search)
  const requested=params.get('to')||'/'
  const to=/^\/(?:profile|crm|(?:app|builder)\/[a-f0-9-]{36})?$/.test(requested)?requested:'/'
  const finish=()=>location.replace(to==='/'?'/#authenticated':to)
  if(profile)return finish()
  const signup=params.has('signup')
  document.body.className='home'
   root.innerHTML=`<header>${logo}<a href="/">Back to home</a></header>
     <main class="account"><h1>Opening sign-in…</h1><p role="status">Taking you to Tellbase's secure sign-in page.</p>
     <p class="error" role="alert"></p><button class="primary" id="hosted" hidden>Try again</button></main>`
   const begin=async()=>{
     $('#hosted').hidden=true;$('.error').textContent=''
     try{await startAuth(to,signup?'sign-up':'sign-in')}
     catch(e){$('.error').textContent=e.message;$('#hosted').hidden=false}
   }
   $('#hosted').onclick=begin
   begin()
}
async function login(next, screenHint = 'sign-in', intent = '') {
  if (workos) {
    const draft=$('textarea')?.value.trim()
    const hasBuild=!id && (draft || buildDocuments.length);
    if(hasBuild)sessionStorage.setItem('builder-draft',draft||'')
    else sessionStorage.removeItem('builder-draft')
    if(hasBuild)sessionStorage.setItem('builder-options',JSON.stringify(buildOptions()))
    else sessionStorage.removeItem('builder-options')
    if(intent)sessionStorage.setItem('pending-build',JSON.stringify({intent,time:Date.now()}))
    else sessionStorage.removeItem('pending-build')
    try{await startAuth(location.pathname,screenHint)}
    catch(e){
      const message=$('.composer .error')||$('.error')
      if(message)message.textContent=e.message
      else section('Sign-in unavailable',`<p role="alert">${esc(e.message)}</p><a href="/login">Try again</a>`)
    }
    return
  }
  if (needsSetup && !setup) {
    inlineForm(
      'Set up your studio',
      '<p>Open the owner setup link printed by npm start in your terminal.</p>',
      'Got it',
      () => closeSection(),
    );
    return;
  }
  const create = needsSetup && setup;
  inlineForm(
    create ? 'Create owner account' : 'Sign in',
    (create ? '<label>Name<input name="name" required></label>' : '') +
      '<label>Email<input name="email" type="email" required></label><label>Password<input name="password" type="password" required minlength="10" placeholder="At least 10 characters"></label>',
    create ? 'Create account' : 'Sign in',
    async (data) => {
      await api(create ? 'setup' : 'login', create ? { ...data, token: setup } : data);
      profile = await api('me');
      needsSetup = false;
      closeSection();
      if (!profile.user.studio) return location.assign('/crm');
      if (next) next();
      else if (id) await render();
      else await home();
    },
  );
}
const examples = {
  'Car dealership':
    'Build a dealership app with vehicle inventory, unique VINs, customers, test drives and sales linked to vehicles.',
  'Repair shop': 'Build a repair shop with a triage queue for incoming requests, a visit calendar and a customer directory with linked repair history.',
  'Warehouse': 'Track stock by SKU, quantity and reorder level. Include supplier profiles and a purchase ledger.',
  'Project office': 'Give me a timeline of client projects and a task board with planned hours by stage.',
  'Design studio':
    'Track clients, design projects, budgets, review stages and deadlines in a studio with a teal accent.',
  'Real estate': 'Manage property listings, agents, buyers and scheduled viewings. Use cards for listings.',
};
const voiceButton = `<button id="dictate" type="button" aria-label="Voice input" aria-pressed="false" title="Start voice input">
  <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" aria-hidden="true">
    <rect x="9" y="2" width="6" height="13" rx="3"/><path d="M5 10v2a7 7 0 0 0 14 0v-2M12 19v3"/>
  </svg>
  <svg width="18" height="18" viewBox="0 0 18 18" fill="currentColor" aria-hidden="true"><rect x="3" y="3" width="12" height="12" rx="2"/></svg>
</button>`;

function bindDictation(form) {
  const button = form.querySelector('#dictate');
  const prompt = form.querySelector('textarea');
  const status = form.querySelector('#voice-status');
  const Recognition = window.SpeechRecognition || window.webkitSpeechRecognition;
  let active;
  button.onclick = () => {
    if (active) {
      status.textContent = 'Finishing…';
      active.stop();
      return;
    }
    if (!Recognition) {
      status.textContent = 'Voice input is unavailable in this browser. Try your keyboard’s dictation feature.';
      return;
    }
    if (prompt.readOnly) return;
    if (prompt.value.length >= prompt.maxLength) {
      status.textContent = 'Shorten the prompt before adding more text.';
      return;
    }
    const initial = prompt.value;
    const recognition = new Recognition();
    const events = new AbortController();
    const options = {signal: events.signal};
    function finish(message = '') {
      if (active !== recognition) return;
      active = null;
      events.abort();
      status.textContent = message;
      button.setAttribute('aria-pressed', 'false');
      button.title = 'Start voice input';
    }
    function cancel(message) {
      finish(message);
      recognition.abort();
    }
    recognition.lang = navigator.language || document.documentElement.lang;
    recognition.continuous = true;
    recognition.interimResults = true;
    recognition.onstart = () => {
      if (active === recognition) status.textContent = 'Listening… Press the stop button when done.';
    };
    recognition.onresult = event => {
      if (active !== recognition) return;
      // Each result list includes earlier final phrases and the current, revisable phrase.
      const transcript = Array.from(event.results, result => result[0].transcript.trim()).filter(Boolean).join(' ');
      if (!transcript) return;
      const text = initial + (initial && !/\s$/.test(initial) ? ' ' : '') + transcript;
      prompt.value = text.slice(0, prompt.maxLength);
      prompt.scrollTop = prompt.scrollHeight;
      if (text.length >= prompt.maxLength) cancel('Prompt limit reached. Review the text before building.');
    };
    recognition.onerror = event => {
      const messages = {
        'not-allowed': 'Allow microphone access in your browser to use voice input.',
        'service-not-allowed': 'Speech recognition is blocked in this browser.',
        'audio-capture': 'No microphone available. Check your input device.',
        'no-speech': 'No speech detected. Tap the microphone to try again.',
        network: 'Voice input couldn’t connect. Check your connection and try again.',
      };
      finish(messages[event.error] || 'Voice input stopped. You can keep typing.');
    };
    recognition.onend = () => finish();
    // Keep the visible draft and ignore late results when the user takes over.
    prompt.addEventListener('input', () => cancel(), options);
    form.addEventListener('submit', () => cancel(), options);
    document.addEventListener('click', event => {
      if (!form.contains(event.target) || event.target.closest('#ideas, #data-menu')) cancel();
    }, options);
    document.addEventListener('keydown', event => {
      if (event.key === 'Escape') cancel();
    }, options);
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) cancel();
    }, options);
    window.addEventListener('pagehide', () => cancel(), options);
    active = recognition;
    button.setAttribute('aria-pressed', 'true');
    button.title = 'Stop voice input';
    status.textContent = 'Starting microphone…';
    try { recognition.start(); }
    catch { finish('Couldn’t start voice input. Check microphone access and try again.'); }
  };
}

function composer(edit = false) {
  return (
    '<form class="composer"><textarea name="prompt" aria-label="Describe ' +
    (edit ? 'changes' : 'your app') +
    '" maxlength="1500" minlength="3" required placeholder="' +
    (edit
      ? 'What would you like to change?'
      : 'Describe your business and what you want to manage…') +
    '"></textarea>' + (edit ? `<div id="build-files"></div>
    <button type="button" class="soft" id="attach-files">+ Attach files</button>
    <input hidden style="display:none" id="document-input" type="file" accept=".csv,.xlsx,.pdf" multiple>
    <div id="file-options" hidden><label>Use files to<select id="import-data">
      <option value="structure">Update design only</option>
      <option value="import">Update and append records</option>
    </select></label><small>Extracted content goes to AI for review. Existing records stay unchanged.</small></div>
    <small>CSV, XLSX or PDF · 3 files, 5 MB each</small>` : '<div id="build-files"></div><span id="data-status" role="status"></span><div id="voice-status" role="status"></div>') + '<div class="row between">' +
    (edit
      ? '<span></span>'
       : '<div class="row composer-tools"><details id="data-menu"><summary aria-label="Add data or files" title="Add data or files"><svg aria-hidden="true" width="20" height="20" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"><path d="M3.5 10h13M10 3.5v13"/></svg></summary><div class="build-options"><label class="check"><input type="checkbox" id="seed-data">Create sample data</label><small id="sample-help">Fictional records for early testing.</small><button type="button" id="attach-files">Attach files…</button><input id="document-input" type="file" accept=".csv,.xlsx,.pdf" multiple hidden><div id="file-options" hidden><label>Use files to<select id="import-data"><option value="import">Design app and import data</option><option value="structure">Design app only</option></select></label></div><small>CSV, XLSX or text PDF. Up to 3 files, 5 MB each. Extracted content is sent to AI; review before saving.</small></div></details><button type="button" id="ideas" aria-label="Examples" title="Examples" aria-controls="inline"><svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"><path d="M9 17c0-4-4-4-4-9a7 7 0 1 1 14 0c0 5-4 5-4 9zM10 21h4"/></svg><span>Examples</span></button></div>') +
    (edit ? '' : '<div class="composer-actions">' + voiceButton) +
    '<button type="submit" class="primary">' +
    (edit ? 'Update app ↑</button>' : 'Build app ↑</button></div>') +
    '</div><div role="alert" class="error"></div></form>'
  );
}
function reviewFiles(result, plan, edit) {
  const titles=new Map(plan.spec.entities.map(e=>[e.key,e.fields[0].key]));
  const names=new Map(plan.records.map(r=>[r.key,r.cells[titles.get(r.entity)] || r.key]));
  section(edit ? 'Review update' : 'Review your app and import', `<p>${esc(plan.spec.name)} · ${plan.records.length} records ready to save. ${edit ? 'No changes saved yet. Imports append records. Undo only affects design.' : 'No app has been saved yet.'}</p>` +
    (edit ? designChanges(app.spec,plan.spec) : '') +
    plan.spec.entities.map(e => {
      const rows = plan.records.filter(r => r.entity === e.key);
      return `<h3>${esc(e.label)} · ${e.view} · ${rows.length} records</h3><p>${e.fields.map(f=>esc(f.label)+' ('+esc(f.type)+')').join(', ')}</p>` +
        rows.slice(0,3).map(r=>`<p>${e.fields.map(f=>esc(f.label)+': '+esc(f.target ? names.get(r.cells[f.key]) : r.cells[f.key])).join(' · ')}</p>`).join('');
    }).join('') + (result.mappingNotes.length ? '<h3>Column mappings</h3><ul>'+result.mappingNotes.map(w=>'<li>'+esc(w)+'</li>').join('')+'</ul>' : '') + (result.warnings.length ? '<h3>Warnings</h3><ul>'+result.warnings.map(w=>'<li>'+esc(w)+'</li>').join('')+'</ul>' : '') +
    `<form><button type="submit" class="primary">${edit ? 'Confirm update' : 'Confirm and build app'}</button><p class="error" role="alert"></p></form>`);
}
function bindComposer(edit) {
  const form = $('.composer');
  if (!edit) {
    bindDictation(form);
    $('#seed-data').onchange = showDocuments;
  }
  $('#import-data').onchange = showDocuments;
  $('#attach-files').onclick = () => { $('#document-input').click(); };
  $('#document-input').onchange = async event => {
    const input = event.target, files = [...input.files], msg = $('.composer .error');
    const button = form.querySelector('[type=submit]');
    button.disabled = true; input.disabled = true; msg.textContent = 'Reading files…';
    try {
      if (buildDocuments.length + files.length > 3) throw Error('Attach at most 3 files.');
      const { extractDocument } = await import('/documents.bundle.js');
      const next = [...buildDocuments];
      for (const file of files) next.push(await extractDocument(file));
      if (JSON.stringify(next).length > 250000 || next.reduce((n,d)=>n+(d.sheets||[]).reduce((m,s)=>m+s.rows.length,0),0) > 1000) throw Error('Use at most 1,000 rows and 250 KB of extracted content.');
      buildDocuments = next; showDocuments(); if (!edit) $('#data-menu').open=false; msg.textContent = '';
    } catch (e) { msg.textContent = e.message; }
    finally { input.value = ''; input.disabled = false; button.disabled = false; }
  };
  showDocuments();
  $('textarea').onkeydown = (e) => {
    if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
      e.preventDefault();
      form.requestSubmit();
    }
  };
  submit(form, edit ? 'Updating…' : 'Building…', async (data) => {
    if (!ready)
      throw Error(
        'Add FIREWORKS_API_KEY to .env and restart the server to use prompts.' +
          (edit ? '' : ' Open Examples to try Studio Desk.'),
      );
    if (!profile) return login(() => form.requestSubmit(),'sign-in','create');
    if (edit) {
      const revision = app.revision;
      const save = async payload=>{
        const result=await api('apps/' + id + '/edit', { ...payload, revision });
        if(result.page) page=result.page;
        buildDocuments=[];
        form.elements.prompt.value='';
        browse={};
        view=null;
        await render();
        $('#update-status').textContent='Changes saved.';
      };
      if (!buildDocuments.length) return save({...data,page});
      const request={prompt:data.prompt,revision,page,documents:buildDocuments,importData:$('#import-data').value==='import'};
      const snapshot=JSON.stringify(request);
      const result=await api('apps/'+id+'/prepare-edit',request);
      const current=()=>form.isConnected && snapshot===JSON.stringify({...request,prompt:form.elements.prompt.value,page,documents:buildDocuments,importData:$('#import-data').value==='import'});
      if (!current()) throw Error('Inputs changed. Review again.');
      reviewFiles(result,{...result.prepared,spec:result.spec},true);
      submit($('#inline form'),'Saving…',async()=>{
        if (!current()) throw Error('Inputs changed. Review again.');
        await save({prompt:data.prompt,prepared:result.prepared});
      });
    } else {
      const heading=$('.hero h1'), previousHeading=heading.innerHTML;heading.textContent='Building your app…'
      $('#dictate').disabled=true;
      $('textarea').readOnly=true
      try{
        const request = { prompt: data.prompt, ...buildOptions() };
        if (buildDocuments.length) {
          const result = await api('apps/prepare', request), plan = result.prepared;
          reviewFiles(result, plan, false);
          submit($('#inline form'), 'Saving…', async () => {
            const saved = await api('apps', { prompt: request.prompt, prepared: plan });
            sessionStorage.removeItem('builder-options');
            location.replace('/builder/' + saved.id);
          });
          heading.innerHTML=previousHeading;$('#dictate').disabled=false; $('textarea').readOnly=false;
        } else location.replace('/builder/' + (await api('apps', request)).id);
      }
      catch(e){heading.innerHTML=previousHeading;$('#dictate').disabled=false; $('textarea').readOnly=false;throw e}
    }
  });
}
function setupShowcase() {
  const rail = $('.use-cases');
  if (!rail) return;
  const cases = [
    ['rose','Honeycomb Bakery','Orders',18,'Friday pickups',['Lemon tart × 6','Packed','Birthday cake','Decorating','Sourdough × 4','Baking'],'Plan custom orders','Match each order to a customer, pickup time and deposit. See what still needs baking before the morning rush.','bakery'],
    ['lilac','Tempo Music','Lessons',24,'Lessons this week',['Maya · Piano','Mon 4 pm','Ben · Guitar','Tue 5 pm','Leah · Voice','Thu 3 pm'],'Schedule music lessons','Pair students with teachers, log attendance and track how many lessons remain in each package.','music school'],
    ['aqua','Westside Cycles','Repairs',7,'Bikes in the shop',['Marin · Brake pads','Ready','Trek · Tune-up','On stand','Giant · New chain','Parts due'],'Run a repair queue','Track each bike from drop-off to collection. Keep estimates, parts and mechanic notes with the repair ticket.','bike shop'],
    ['sand','Gather Table','Events',6,'Upcoming events',['Garden wedding','120 guests','Team lunch','35 guests','Gallery opening','80 guests'],'Coordinate catering','Connect menus and dietary requests to guest counts, venue contacts and delivery times for each event.','catering'],
    ['blue','Haven Homes','Maintenance',14,'Open requests',['4B · Leaky tap','Assigned','2A · Heating','Urgent','6C · Door lock','Booked'],'Handle tenant requests','Link service requests to units and tenants. Assign a contractor and record visit dates and repair costs.','rental'],
    ['rose','Petal Press','Weddings',11,'Booked weddings',['Rae + Jo','Quote sent','Sam + Ellis','Deposit paid','Kit + Alex','Confirmed'],'Design wedding flowers','Track bouquets, flower varieties and stem counts by wedding. Group purchases by grower and delivery date.','florist'],
    ['','Trail Friends','Volunteers',42,'Shifts filled',['Creek cleanup','8 of 10','Trail repairs','12 of 12','Tree planting','22 of 25'],'Fill volunteer shifts','Match volunteers to projects by skill and availability. Track open spots and hours served at each site.','nonprofit'],
    ['lilac','Frame House','Rentals',16,'Items checked out',['Camera kit A','Due today','Tripod 02','Returned','35 mm lens','Due Fri'],'Manage gear rentals','Log serial numbers, renters and return dates. Record equipment condition before and after every rental.','gear rental'],
    ['sand','Cedar Works','Jobs',8,'Active job sites',['Elm St · Kitchen','Framing','Pine Ave · Deck','Finishing','Lake Rd · Bath','Tiling'],'Track renovation costs','Compare labor and material costs with each estimate. Keep change orders and approvals tied to the job.','contractor'],
    ['aqua','Good Paws','Grooming',10,'Appointments today',['Mochi · Bath','9 am','Pepper · Trim','11 am','Scout · Full groom','1 pm'],'Book grooming visits','Save coat details and grooming preferences for each pet. Link appointments to owners and pickup times.','groomer'],
    ['blue','Signal Search','Hiring',32,'Active candidates',['Product designer','Screening','Sales lead','Interviews','Data analyst','Offer'],'Organize hiring','Track applicants by role and stage. Keep interview notes, scorecards and next steps with each candidate.','recruiting'],
    ['','Little Acre','Harvest',56,'Produce boxes',['Family share','30 boxes','Small share','18 boxes','Market pickup','8 boxes'],'Pack weekly farm shares','Connect subscribers to box sizes and pickup sites. Track skipped weeks and produce quantities for each harvest.','farm']
  ];
  for (const [tone,name,view,count,label,rows,title,brief,kind] of cases) {
    const card = document.createElement('article');
    card.className = 'use-case';
    card.innerHTML = `
      <div class="mini-app ${tone}">
        <div class="mini-top">${name}<span>${view}</span></div>
        <div class="mini-stat"><strong>${count}</strong><span>${label}</span></div>
        ${[0,2,4].map(i => `<div class="mini-row"><b>${rows[i]}</b><span>${rows[i+1]}</span></div>`).join('')}
      </div>
      <div class="case-copy"><h3>${title}</h3><p>${brief}</p>
        <button type="button" data-prompt="Build a ${kind} app. ${brief}">Try a ${kind} brief ↗</button>
      </div>`;
    rail.append(card);
  }

  // Repeat the first viewport so the wrap lands on identical pixels.
  const first = rail.firstElementChild;
  const copies = Array.from(rail.children).slice(0,4).map(card => {
    const copy = card.cloneNode(true);
    copy.setAttribute('aria-hidden','true');
    copy.querySelector('button').tabIndex = -1;
    rail.append(copy);
    return copy;
  });
  const cycle = () => copies[0].offsetLeft - first.offsetLeft;
  const motion = $('#case-motion');
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  let paused, frame, last, fraction = 0;
  function tick(now) {
    if (!rail.isConnected) return;
    if (!rail.matches(':hover, :focus-within') && rail.clientWidth) {
      fraction += Math.min(now - last, 64) * 0.036;
      rail.scrollLeft = (rail.scrollLeft + Math.floor(fraction)) % cycle();
      fraction %= 1;
    }
    last = now;
    frame = requestAnimationFrame(tick);
  }
  function pause(value) {
    paused = value;
    motion.textContent = paused ? 'Play' : 'Pause';
    cancelAnimationFrame(frame);
    if (!paused) {
      last = performance.now();
      frame = requestAnimationFrame(tick);
    }
  }
  pause(reduced.matches);
  motion.onclick = () => pause(!paused);
  rail.ontouchstart = () => pause(true);
  rail.onwheel = event => { if (event.deltaX) pause(true); };
  function step(direction) {
    pause(true);
    const stride = first.nextElementSibling.offsetLeft - first.offsetLeft;
    const index = rail.scrollLeft / stride;
    const next = direction > 0 ? Math.floor(index + .01)+1 : Math.ceil(index - .01)-1;
    rail.scrollLeft = (next * stride + cycle()) % cycle();
  }
  $('#case-prev').onclick = () => step(-1);
  $('#case-next').onclick = () => step(1);
}

async function home() {
  document.body.className = 'home landing';
  document.body.style.setProperty('--hero-art', `url("${heroVariant.background}?v=street1")`);
  const apps = profile ? await api('apps') : [];
  const crm = profile?.user.studio || profile?.workspaces.length || !workos;
  root.innerHTML = `
    <header>${logo}
      <div class="actions">
        ${apps.length ? '<button id="my-apps">My apps</button>' : ''}
        ${profile ? profileLink() : '<button id="account">Sign in</button>'}
        ${!profile && workos ? '<button class="primary" id="signup">Create account</button>' : ''}
      </div>
    </header>
    <main id="build" class="hero">
      <h1>${heroVariant.headline}</h1>
      <p class="intro">Describe your business to build an app that fits.</p>
      ${composer()}
    </main>${landingContent}`;
  setupShowcase();
  document.querySelectorAll('[data-prompt]').forEach(button => {
    button.onclick = () => {
      closeSection();
      $('textarea').value = examples[button.dataset.prompt] ?? button.dataset.prompt;
      $('#build').scrollIntoView({block:'start'});
      $('textarea').focus({preventScroll:true});
    };
  });
  function showMenu(title, content) {
    section(title, `<div class="menu">${content}</div>`);
  }
  const links =
    (crm ? '<a href="/crm">CRM workspaces ↗</a>' : '') + '<a href="/demo">Explore the CRM demo ↗</a>';
  if (apps.length)
    $('#my-apps').onclick = () =>
      showMenu(
        'My apps',
        apps
          .map(
            (a) =>
              '<a href="/builder/' +
              a.id +
              '"><span style="color:' +
              a.accent +
              '">◆</span> ' +
              esc(a.name) +
              ' ↗</a>',
          )
          .join('') + links,
      );
  $('#ideas').onclick = () => {
    showMenu(
      'Try an example',
      Object.keys(examples)
        .map((n) => '<button data-example>' + n + ' ↗</button>')
        .join('') +
        '<hr><small>Ready to use · No AI needed</small><button id="starter" data-template="studio">Use Studio Desk template</button>' +
        '<button data-template="service">Field Service · Booking calendar and requests</button>' +
        '<button data-template="warehouse">Supply Room · Stock and purchasing</button>' +
        '<button data-template="projects">Project Office · Timeline and task board</button>' +
        links +
        '<p id="notice" class="error" role="alert"></p>',
    );
    document.querySelectorAll('[data-example]').forEach(
      (button, i) =>
        (button.onclick = () => {
          closeSection();
          $('textarea').value = Object.values(examples)[i];
          $('textarea').focus();
        }),
    );
    document.querySelectorAll('[data-template]').forEach(b=>b.onclick=()=>start(b.dataset.template));
  };
  if ($('#signup')) $('#signup').onclick = () => login(null, 'sign-up');
  if($('#account'))$('#account').onclick=()=>login();
  if(location.hash==='#apps')$('#my-apps')?.click()
  const start = async (template='studio') => {
    if (!profile) {
      closeSection();
      return login(()=>start(template),'sign-in','template/'+template);
    }
    document.querySelectorAll('[data-template]').forEach(b=>b.disabled=true);
    try {
      location.assign('/builder/' + (await api('apps', { template })).id);
    } catch (e) {
      $('.composer .error').textContent = e.message;
      closeSection();
    }
  };
  bindComposer(false);
  if(profile){
    const draft=sessionStorage.getItem('builder-draft')
    const pending=sessionStorage.getItem('pending-build')
    const savedOptions=sessionStorage.getItem('builder-options')
    if(savedOptions){
      try{
        const options=JSON.parse(savedOptions);buildDocuments=options.documents||[];
         $('#seed-data').checked=!!options.seedData;$('#import-data').value=options.importData===false?'structure':'import';showDocuments();
      }catch{buildDocuments=[]}
      sessionStorage.removeItem('builder-options')
    }
    sessionStorage.removeItem('pending-build')
    sessionStorage.removeItem('builder-draft')
    if(draft)$('textarea').value=draft
    if(location.hash==='#authenticated'){
      history.replaceState(null,'','/')
      const {intent,time}=JSON.parse(pending||'{}')
      if(Date.now()-time<1800000){
        if(intent==='template' || intent?.startsWith('template/')) return start(intent.split('/')[1]);
         if(intent==='create' && (draft || buildDocuments.length))$('.composer').requestSubmit()
      }
    }
  }
  if (setup && needsSetup) login();
}
const records = (k) => app.rows.filter((r) => r.entity === k);
async function readAttachment(file) {
  if (!file) return;
  if (!file.size || file.size>1048576) throw Error('Choose a nonempty file up to 1 MiB.');
  if (!/\.(pdf|png|jpe?g|webp|gif|txt|csv|xlsx|docx)$/i.test(file.name)) throw Error('Unsupported attachment format.');
  const data = await new Promise((resolve,reject)=>{
    const reader=new FileReader();
    reader.onerror=()=>reject(Error('Unable to read attachment.'));
    reader.onload=()=>resolve(reader.result.split(',')[1]);
    reader.readAsDataURL(file);
  });
  return {name:file.name,data};
}
async function downloadAttachment(file,form) {
  try {
    const {payload}=await api('apps/'+id+'/files/'+file.id);
    const bytes=Uint8Array.from(atob(payload),c=>c.charCodeAt(0));
    const link=document.createElement('a');
    link.href=URL.createObjectURL(new Blob([bytes],{type:'application/octet-stream'}));
    link.download=file.filename;
    link.click();
    setTimeout(()=>URL.revokeObjectURL(link.href),30000);
  } catch(error) { form.querySelector('.error').textContent=error.message; }
}
function recordForm(e, row, defaults = {}, back) {
  const files = app.files.filter(file=>file.record_id===row?.id);
  const attachments = `<details><summary>Attachments (${files.length})</summary>
    ${files.map((file,i)=>`<div class="row between"><button type="button" data-download="${i}">↓ ${esc(file.filename)}</button>
      <label><input type="checkbox" data-remove="${file.id}"> Remove</label></div>`).join('')}
    <label>Add a file<input type="file" id="attachment" accept=".png,.jpg,.jpeg,.gif,.webp,.pdf,.txt,.csv,.docx,.xlsx"></label>
    <small>Images, PDFs, TXT, CSV, DOCX or XLSX · 1 MiB per file · up to five per record. Changes apply on save.</small></details>`;
  const fields = e.fields
    .map((f) => {
      const v = (row ? row.cells : defaults)[f.key] ?? '',
        attrs = ' name="' + f.key + '" ' + (f.required ? 'required' : '');
      const options = f.target
        ? records(f.target).map((r) => [
            r.id,
            r.cells[app.spec.entities.find((t) => t.key === f.target).fields[0].key],
          ])
        : f.options?.map((x) => [x, x]);
      return (
        '<label>' +
        esc(f.label) +
        (f.required ? ' *' : '') +
        (options
          ? '<select' +
            attrs +
            '><option value="">Choose…</option>' +
            options
              .map(
                ([k, n]) =>
                  '<option value="' +
                  esc(k) +
                  '" ' +
                  (v === k ? 'selected' : '') +
                  '>' +
                  esc(n) +
                  '</option>',
              )
              .join('') +
            '</select>' +
            (f.target && !options.length
              ? '<small>Add a record in ' +
                esc(app.spec.entities.find((t) => t.key === f.target).label) +
                ' first.</small>'
              : '')
          : '<input type="' +
            f.type +
            '"' +
            attrs +
            ' value="' +
            esc(v) +
            '" maxlength="1000" step="any" ' +
            (f.min !== undefined ? 'min="' + f.min + '"' : '') +
            '>') +
        '</label>'
      );
    })
    .join('');
  const revision = app.revision;
  inlineForm(
    row ? 'Edit record' : e.ui?.addLabel || 'New record',
    fields + attachments,
    'Save',
    async (cells, action) => {
      for (const f of e.fields)
        if (f.type === 'number' && cells[f.key] !== '') cells[f.key] = Number(cells[f.key]);

      await api(
        'apps/' + id + '/records',
        action === 'delete'
          ? { action, id: row.id, revision }
          : { action: 'save', entity: e.key, cells, id: row?.id, revision,
              removeFiles: [...document.querySelectorAll('#inline [data-remove]:checked')].map(el=>el.dataset.remove),
              file: await readAttachment($('#attachment').files[0]) },
      );
      closeSection();
      await render();
    },
    !!row,
  );
  if (back) $('#back-section').onclick=back;
  document.querySelectorAll('#inline [data-download]').forEach(b=>{
    b.onclick=()=>downloadAttachment(files[b.dataset.download],b.form);
  });
}
function overview() {
  const entities = app.spec.entities;
  const number = new Intl.NumberFormat(undefined, {maximumFractionDigits: 4});
  const localDate = todayKey();
  const charts = [], dates = [], metrics = [], alerts=[];
  const tiles = entities.map(e => {
    const rows = records(e.key);
    const {group:category,quantity,minimum}=pageFields(e);
    if (quantity && minimum && availableViews(e).includes('stock')) {
      const low=rows.filter(r=>isLow(r.cells[quantity.key],r.cells[minimum.key]));
      if (low.length) alerts.push(`<button data-reorder="${e.key}"><small>${esc(e.label)} ↗</small><strong>${low.length}</strong>At or below reorder level</button>`);
    }
    if (category && rows.some(r=>r.cells[category.key])) {
      const counts = new Map(category.options.map(option => [option,0]));
      for (const r of rows) {
        const key = r.cells[category.key] || 'Unspecified';
        counts.set(key, (counts.get(key) || 0)+1);
      }
      const bars = [...counts].filter(([,n]) => n).sort((a,b)=>b[1]-a[1]).map(([label,n]) =>
        `<div class="split"><span>${esc(label)}</span><b>${n}</b></div><progress value="${n}" max="${rows.length}"></progress>`).join('');
      charts.push(`<article><small>${esc(e.label)}</small><h3>${esc(category.label)}</h3>${bars}</article>`);
    }
    const measures = e.fields.filter(f => f.type==='number' && !f.unique && f.aggregate!=='none' &&
      (f.aggregate || /\b(amount|revenue|cost|budget|total|quantity|units|hours|rating|score|price|rate)\b/i.test(f.label)) &&
      rows.some(r=>typeof r.cells[f.key]==='number'));
    for (const numeric of measures.slice(0,2)) {
      const values = rows.map(r=>r.cells[numeric.key]).filter(v=>typeof v==='number');
      const sum = values.reduce((a,b)=>a+b,0);
      const average = numeric.aggregate ? numeric.aggregate==='average' : /price|rate|score|rating|percent|%/i.test(numeric.label);
      const value = average ? sum/values.length : sum;
      if (Number.isFinite(value)) metrics.push(`<article><small>${esc(e.label)} · ${values.length} values</small>
        <strong>${number.format(value)}</strong>${average?'Average':'Total'} ${esc(numeric.label)}</article>`);
    }
    for (const f of e.fields.filter(f=>f.type==='date')) {
      for (const r of rows) if (r.cells[f.key]>=localDate) dates.push({e,r,f,date:r.cells[f.key]});
    }
    return `<button data-collection="${e.key}"><small>${esc(e.label)} ↗</small><strong>${rows.length}</strong>${rows.length===1?'record':'records'}</button>`;
  });
  dates.sort((a,b)=>a.date.localeCompare(b.date));
  const upcoming = dates.slice(0,6).map(({e,r,f,date},i)=>`<button class="split" data-event="${i}">
    <span>${esc(r.cells[e.fields[0].key])}<small>${esc(e.label)} · ${esc(f.label)}</small></span>
    <time>${date===localDate?'Today':esc(date)}</time></button>`).join('');
  const blocks={
    counts:`<div class="insights">${tiles.join('')}</div>`,
    metrics:`<div class="insights">${metrics.join('')}</div>`,
    upcoming:upcoming?`<div class="insights charts"><article><h3>Upcoming dates</h3>${upcoming}</article></div>`:'',
    charts:`<div class="insights charts">${charts.join('')}</div>`,
    alerts:`<div class="insights">${alerts.join('')}</div>`,
    quick:`<h3>Quick add</h3><div class="row">${entities.map(e=>`<button class="soft" data-add="${e.key}">+ ${esc(e.ui?.addLabel || e.label)}</button>`).join('')}</div>`
  };
  const dashboard=app.spec.dashboard || Object.keys(blocks);
  $('.content').innerHTML = `<h2>Overview</h2>
    ${app.rows.some(r=>r.source==='sample')?'<p>Includes fictional sample data.</p>':''}
    ${dashboard.map(k=>blocks[k]).join('')}`;
  if (!$('.content .insights>*') && !dashboard.includes('quick'))
    $('.content').insertAdjacentHTML('beforeend','<p class="empty">No activity to show yet.</p>');
  document.querySelectorAll('[data-reorder]').forEach(b=>b.onclick=()=>{
    page=b.dataset.reorder;
    view='stock';
    browse=newBrowser(page);
    browse.low=true;
    showPage();
  });
  document.querySelectorAll('[data-collection]').forEach(b=>b.onclick=()=>{
    page=b.dataset.collection;
    view=null;
    showPage();
  });
  document.querySelectorAll('[data-add]').forEach(b=>b.onclick=()=>recordForm(entities.find(e=>e.key===b.dataset.add)));
  document.querySelectorAll('[data-event]').forEach(b=>b.onclick=()=>{
    const {e,r}=dates[b.dataset.event];
    openRecord(e,r);
  });
}
function todayKey() {
  const now = new Date();
  return new Date(now.getTime()-now.getTimezoneOffset()*60000).toISOString().slice(0,10);
}

function calendarMarkup(e, matches, index, month, selected) {
  const first = new Date(month+'-01T00:00:00Z');
  const last = new Date(first);
  last.setUTCMonth(last.getUTCMonth()+1,0);
  const groups = new Map();
  for (const row of matches) {
    const date = row.values[index] || '';
    if (!groups.has(date)) groups.set(date,[]);
    groups.get(date).push(row);
  }
  const today = todayKey();
  const days = Array.from({length:last.getUTCDate()}, (_,i)=>{
    const date = month+'-'+String(i+1).padStart(2,'0');
    const count = groups.get(date)?.length || 0;
    return `<button data-day="${date}" aria-label="${date}, ${count} records" aria-pressed="${selected===date}"
      ${date===today?'aria-current="date"':''} ${i===0?'style="grid-column-start:'+(first.getUTCDay()+1)+'"':''}>
      ${i+1}<small>${count || ''}</small></button>`;
  });
  const dates = selected ? [selected] : [...groups.keys()].filter(d=>d.startsWith(month)).sort();
  const agenda = date => `<section>
    <div class="row between"><strong>${date || 'Unscheduled'}</strong>
    ${date ? `<button class="soft" data-schedule="${date}">+ Add</button>` : ''}</div>
    ${(groups.get(date)||[]).map(r=>`<button class="appointment" data-id="${r.id}">${esc(r.values[0])}
      ${summaryFields(e,r,[index],2)}</button>`).join('')}
    </section>`;
  return `<div class="planner"><div>
    <div class="row between">
      <button data-month="-1" aria-label="Previous month">←</button>
      <strong aria-live="polite">${first.toLocaleDateString(undefined,{month:'long',year:'numeric',timeZone:'UTC'})}</strong>
      <button data-month="1" aria-label="Next month">→</button>
    </div>
    <div class="month-grid">${['Su','Mo','Tu','We','Th','Fr','Sa'].map(d=>`<small>${d}</small>`).join('')}${days.join('')}</div>
    <div class="row"><button class="soft" data-month="0">Today</button>
      <button class="soft" data-day="">Full month</button></div>
    </div><div class="agenda">${dates.map(agenda).join('') || '<p>No matching records this month. Choose a day to add one.</p>'}
    ${!selected && groups.has('') ? agenda('') : ''}</div></div>`;
}

function newBrowser(page) {
  return {page, design:app.history.length, query:'', filters:new Map(), month:todayKey().slice(0,7), day:'', offset:0};
}
let browse = {};
function showPage() {
  if (browse.page !== page || browse.design !== app.history.length)
    browse = newBrowser(page);
  const e = app.spec.entities.find((x) => x.key === page) || app.spec.entities[0];
  if (page && page!==e.key) {page=e.key;view=null;browse=newBrowser(page);}
  const modes = availableViews(e);
  const rows = records(page), style = modes.includes(view) ? view : e.view;
  $('nav').innerHTML =
    '<h3>' +
    esc(app.spec.name) +
    '</h3><button class="'+(!page?'primary':'')+'">Overview</button>' +
    app.spec.entities
      .map(
        (t) =>
          '<button class="' +
          (page && t === e ? 'primary' : '') +
          '" data-key="' +
          t.key +
          '">' +
          esc(t.label) +
          ' · ' +
          records(t.key).length +
          '</button>',
      )
      .join('');
  document.querySelectorAll('nav button').forEach(
    (b) =>
      (b.onclick = () => {
        page = b.dataset.key;
        view = null;
        showPage();
      }),
  );
  if (!page) return overview();
  const bound=pageFields(e);
  const indices=Object.fromEntries(Object.entries(bound).map(([role,field])=>[role,e.fields.indexOf(field)]));
  const {group,date,end,quantity,minimum,amount}=indices;
  const dates=e.fields.filter(f=>f.type==='date');
  const filters = e.fields.map((f,i)=>f.type==='select' ? `<select data-filter="${i}" aria-label="Filter by ${esc(f.label)}">
    <option value="">All · ${esc(f.label)}</option>
    ${f.options.map(o=>`<option value="${esc(o)}" ${browse.filters.get(i)===o?'selected':''}>${esc(o)}</option>`).join('')}
    </select>` : '').join('');
  const dateField = dates.find(f=>f.key===browse.date) || bound.date;
  $('.content').innerHTML = `<div class="row between"><h2>${esc(e.label)}</h2><div class="row view-switcher">
    ${modes.length>1?modes.map(mode=>`<button class="soft" data-mode="${mode}" aria-pressed="${mode===style}">${viewIcon(mode)}${app.catalog.components[mode].label}</button>`).join(''):''}
    <button id="new" class="primary">+ ${esc(e.ui?.addLabel || 'New record')}</button></div></div>
    <div class="row record-tools"><input type="search" aria-label="Search records" placeholder="Search records" value="${esc(browse.query)}">
    ${filters}
    ${style==='calendar' && dates.length>1 ? `<select id="date-field" aria-label="Calendar date field">${dates.map(f=>`<option value="${f.key}" ${f===dateField?'selected':''}>By ${esc(f.label)}</option>`).join('')}</select>` : ''}
    <button class="soft" id="reset-search">Clear filters</button></div><div role="status" id="action-status"></div><div class="scroll"></div><div class="row between" id="pager"></div>`;
  const add = (extra={}) => recordForm(e,null,{
    ...Object.fromEntries([...browse.filters].map(([i,value])=>[e.fields[i].key,value])), ...extra
  });
  $('#new').onclick = () => add(style==='calendar' && browse.day ? {[dateField.key]:browse.day} : {});
  document.querySelectorAll('[data-filter]').forEach(select=>select.onchange=()=>{
    const i = Number(select.dataset.filter);
    if (select.value) browse.filters.set(i,select.value);
    else browse.filters.delete(i);
    list();
  });
  $('#reset-search').onclick=()=>{
    browse.filters.clear();
    browse.low=false;
    browse.query='';
    browse.offset=0;
    showPage();
  };
  if ($('#date-field')) $('#date-field').onchange=event=>{
    browse.date=event.target.value;
    browse.day='';
    showPage();
  };
  document.querySelectorAll('[data-mode]').forEach(button=>button.onclick=()=>{
    view=button.dataset.mode;
    browse.low=false;
    browse.offset=0;
    showPage();
  });
  const titles = new Map(
    app.rows.map((r) => [r.id, r.cells[app.spec.entities.find((t) => t.key === r.entity).fields[0].key]]),
  );
  const byDate = ['timeline','queue','ledger'].includes(style) && date>=0;
  let column = byDate ? date : 0, direction = style==='ledger' && byDate ? -1 : 1;
  function list(offset = 0) {
    browse.query = $('.record-tools input').value;
    const term = browse.query.toLowerCase();
    $('#reset-search').hidden = !term && !browse.filters.size && !browse.low;
    const pool = rows
      .map((r) => ({
        id: r.id,
        values: e.fields.map((f) => (f.target ? titles.get(r.cells[f.key]) : r.cells[f.key])),
      }))
      .filter((r) => [...browse.filters].every(([i,v])=>(style==='queue' && i===group) || r.values[i]===v) && r.values.join(' ').toLowerCase().includes(term));
    const matches=pool.filter(r=>(!browse.low || isLow(r.values[quantity],r.values[minimum])) &&
      (style!=='queue' || !browse.filters.has(group) || r.values[group]===browse.filters.get(group)));
    matches.sort((a, b) => {
      const x = a.values[column] ?? '',
        y = b.values[column] ?? '';
      return (
        direction *
        (typeof x === 'number' && typeof y === 'number'
          ? x - y
          : String(x).localeCompare(String(y), undefined, { numeric: true }))
      );
    });
    if (offset>=matches.length) offset=0;
    browse.offset=offset;
    const items = matches.slice(offset, offset + 25);
    $('#pager').innerHTML =
      style !== 'board' && style !== 'calendar' && matches.length > 25
        ? '<button id="back" ' +
          (offset ? '' : 'disabled') +
          '>← Previous</button><small>' +
          (offset + 1) +
          '–' +
          (offset + items.length) +
          ' of ' +
          matches.length +
          '</small><button id="next" ' +
          (offset + 25 >= matches.length ? 'disabled' : '') +
          '>Next →</button>'
        : '';
    if ($('#back')) {
      $('#back').onclick = () => list(offset - 25);
      $('#next').onclick = () => list(offset + 25);
    }
    const body = style==='calendar'
      ? calendarMarkup(e,matches,e.fields.indexOf(dateField),browse.month,browse.day)
      : style==='board' ? boardMarkup(e,matches,group,amount,browse.filters)
      : !items.length
      ? '<div class="empty">' +
        (term || browse.filters.size || browse.low ? 'No matches' :
          `<h3>${esc(e.label)}</h3><p>${esc(app.catalog.components[style].workflow)}</p>
           <button class="primary" id="empty-new">+ ${esc(e.ui?.addLabel || 'Add first record')}</button>`) +
        '</div>'
      : style==='timeline' ? timelineMarkup(e,items,date,end)
      : style==='queue' ? queueMarkup(e,items,group,date)
      : style==='stock' ? stockMarkup(e,items,quantity,minimum)
      : style==='cards'
        ? `<div class="grid">${items.map(r=>`<button class="card" data-id="${r.id}"><h3>${esc(r.values[0])}</h3>
            ${summaryFields(e,r,[],e.fields.length)}</button>`).join('')}</div>`
        : '<table><thead><tr>' +
          e.fields
            .map(
              (f, i) =>
                '<th><button data-sort="' +
                i +
                '">' +
                esc(f.label) +
                (i === column ? (direction === 1 ? ' ↑' : ' ↓') : '') +
                '</button></th>',
            )
            .join('') +
          '<th></th></tr></thead><tbody>' +
          items
            .map(
              (r) =>
                '<tr>' +
                r.values.map((v) => '<td>' + esc(v ?? '—') + '</td>').join('') +
                '<td><button class="soft" data-id="' +
                r.id +
                '">' + (e.ui?.open==='profile'?'View':'Edit') + '</button></td></tr>',
            )
            .join('') +
          '</tbody></table>';
    $('.scroll').innerHTML=workflowSummary(e,style,style==='queue'?pool:matches,indices)+body;
    bindWorkflow(e,indices,list);
    if ($('#empty-new')) $('#empty-new').onclick=()=>add();
    document.querySelectorAll('[data-lane]').forEach(b=>b.onclick=()=>add({[e.fields[group].key]:b.dataset.lane}));
    document.querySelectorAll('[data-schedule]').forEach(b=>b.onclick=()=>add({[dateField.key]:b.dataset.schedule}));
    document.querySelectorAll('[data-day]').forEach(b=>b.onclick=()=>{
      browse.day=b.dataset.day;
      list();
      $(`[data-day="${browse.day}"]`).focus();
    });
    document.querySelectorAll('[data-month]').forEach(b=>b.onclick=()=>{
      const step=Number(b.dataset.month);
      const date=new Date(browse.month+'-01T00:00:00Z');
      date.setUTCMonth(date.getUTCMonth()+step);
      if (date.getUTCFullYear()<0 || date.getUTCFullYear()>9999) return;
      browse.month=step ? date.toISOString().slice(0,7) : todayKey().slice(0,7);
      browse.day=step ? '' : todayKey();
      list();
      $(`[data-month="${step}"]`).focus();
    });
    document.querySelectorAll('[data-sort]').forEach(
      (b) =>
        (b.onclick = () => {
          const i = Number(b.dataset.sort);
          direction = i === column ? -direction : 1;
          column = i;
          list();
        }),
    );
    document.querySelectorAll('[data-id]').forEach(
      (b) =>
        (b.onclick = () =>
          openRecord(
            e,
            rows.find((r) => r.id === b.dataset.id),
          )),
    );
  }
  $('.record-tools input').oninput = () => list();
  list(browse.offset);
}
async function render() {
  if (!profile) {
    root.innerHTML = '<header>' + logo + '<button id="signin">Sign in</button></header>';
    $('#signin').onclick = () => login();
    return login();
  }
  const firstLoad=!app;
  const draft=$('.composer textarea')?.value;
  const importChoice=$('#import-data')?.value;
  app = await api('apps/' + id);
  if (firstLoad) page=app.spec.start || undefined;
  const editing = mode === 'builder',
    color = app.spec.accent;
  const [r, g, b] = color
    .slice(1)
    .match(/../g)
    .map((x) => parseInt(x, 16));
  root.style.setProperty('--accent', color);
  root.style.setProperty('--on', r * 0.299 + g * 0.587 + b * 0.114 > 150 ? '#111' : 'white');
  root.innerHTML =
    '<header>' +
    logo +
    '<div class="row">' + profileLink() +
    '<a class="primary pill" href="/' +
    (editing ? 'app' : 'builder') +
    '/' +
    id +
    '">' +
    (editing ? 'Open app ↗' : 'Edit design') +
    '</a></div></header><main class="' +
    (editing ? 'shell' : '') +
    '">' +
    (editing
      ? '<aside><h3>'+esc(app.spec.name)+'</h3><button id="customize" class="soft">Customize</button>'+composer(true)+
        (app.rows.some(r=>r.source==='sample') ? '<p>Contains fictional sample data.</p><button id="clear-samples">Clear sample data</button>' : '') +
        '<details><summary>Change history</summary><div class="log">' +
        app.history
          .map(
            (h, i) =>
              '<small>' +
              (i ? 'Revision ' + (i + 1) : 'Original brief') +
              '</small><p>' +
              esc(h.prompt) +
              '</p>',
          )
          .join('') +
        '</div></details>' +
        (app.history.length > 1 ? '<button class="soft" id="undo">Undo last design change</button>' : '') +
        '<p id="update-status" role="status"></p></aside>'
      : '') +
    '<section class="preview ' +
    app.spec.layout + ' theme-' + (app.spec.theme || 'classic') +
    '"><nav></nav><div class="content"></div></section></main>';
  if (editing) {
    if (draft) $('.composer textarea').value=draft;
    if (importChoice) $('#import-data').value=importChoice;
    bindComposer(true);
    $('#customize').onclick=customize;
    if ($('#clear-samples')) $('#clear-samples').onclick = async () => {
      const button = $('#clear-samples');
      if (!button.dataset.armed) { button.dataset.armed='yes';button.textContent='Confirm clearing fictional records';return; }
      button.disabled=true;
      try { await api('apps/'+id+'/clear-samples', {revision:app.revision});await render(); }
      catch(e){$('.composer .error').textContent=e.message;button.disabled=false;}
    };
    if ($('#undo'))
      $('#undo').onclick = async () => {
        if(!$('#undo').dataset.armed){
          $('#undo').dataset.armed='yes';$('#undo').textContent='Confirm undo';
          $('#undo').insertAdjacentHTML('afterend','<button id="cancel-undo">Cancel</button>')
          $('#cancel-undo').onclick=()=>{$('#undo').textContent='Undo last design change';delete $('#undo').dataset.armed;$('#cancel-undo').remove()}
          return
        }
        try {
          await api('apps/' + id + '/undo', { revision: app.revision });
          view = null;
          await render();
        } catch (e) {
          $('.composer .error').textContent = e.message;
        }
      };
    $('.log').scrollTop = $('.log').scrollHeight;
  }
  showPage();
}
async function boot() {
  if (location.hash.startsWith('#link=')) return location.replace('/crm' + location.hash);
  if (location.hash === '#demo') return location.replace('/demo#demo');
  const [me, ai] = await Promise.all([api('me'), api('ai')]);
  profile = me;
  workos = me?.workos ?? workos;
  ready = ai.ready;
  if (profile && !workos && !profile.user.studio) return location.replace('/crm');
  if (mode==='login')return authPage()
  if (mode==='profile')return profile?accountPage():login()
  if (id) await render();
  else await home();
}
boot().catch((e) => {
  root.innerHTML = '<header>' + logo + '</header><main class="hero">' + esc(e.message) + '</main>';
});
