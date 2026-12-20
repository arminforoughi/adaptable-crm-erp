const $ = (s) => document.querySelector(s),
  root = $('#root');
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
let workos, profile, ready, needsSetup, app, page, view;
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
    try{const result=await api('logout',{});sessionStorage.removeItem('builder-draft');sessionStorage.removeItem('pending-build');location.replace(result.url||'/')}
    catch(e){$('.error').textContent=e.message}
  }
}
function authPage(){
  const params=new URLSearchParams(location.search)
  const requested=params.get('to')||'/'
  const to=/^\/(?:profile|crm|(?:app|builder)\/[a-f0-9-]{36})?$/.test(requested)?requested:'/'
  const finish=()=>location.replace(to==='/'?'/#authenticated':to)
  if(profile)return finish()
  const signup=params.has('signup')
  document.body.className='home'
  const request=async(path,body)=>{
    const response=await fetch('/auth/'+path,{method:'POST',headers:{'content-type':'application/json','x-crm':'1'},body:JSON.stringify(body)})
    const json=await response.json()
    if(!response.ok)throw Error(json.error||'Please try again.')
    return json
  }
   function step(){
     root.innerHTML=`<header>${logo}<a href="/">Back to home</a></header>
       <main class="account"><h1>${signup?'Join Tellbase':'Welcome back'}</h1>
       <p>${sessionStorage.getItem('pending-build')?'Your brief is saved. Sign in to continue building your app.':'Sign in to your private workspace or create a new account.'}</p>
       <button class="primary" id="hosted">${signup?'Create account':'Continue to sign in'} →</button>
       <p class="error" role="alert"></p></main>`
     $('#hosted').onclick=async()=>{
       $('#hosted').disabled=true
       try{location.assign((await request('start',{to,screenHint:signup?'sign-up':'sign-in'})).url)}
       catch(e){$('.error').textContent=e.message;$('#hosted').disabled=false}
     }
  }
  step()
}
function login(next, screenHint = 'sign-in', intent = '') {
  if (workos) {
    const draft=$('textarea')?.value.trim()
    if(!id && draft)sessionStorage.setItem('builder-draft',draft)
    else sessionStorage.removeItem('builder-draft')
    if(intent)sessionStorage.setItem('pending-build',JSON.stringify({intent,time:Date.now()}))
    else sessionStorage.removeItem('pending-build')
    const target = new URL('/login',location.origin)
    target.searchParams.set('to',location.pathname)
    if(screenHint==='sign-up')target.searchParams.set('signup','1')
    location.assign(target)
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
  'Design studio':
    'Track clients, design projects, budgets, review stages and deadlines in a studio with a teal accent.',
  'Real estate': 'Manage property listings, agents, buyers and scheduled viewings. Use cards for listings.',
};
function composer(edit = false) {
  return (
    '<form class="composer"><textarea name="prompt" aria-label="Describe ' +
    (edit ? 'changes' : 'your app') +
    '" maxlength="1500" minlength="3" required placeholder="' +
    (edit
      ? 'What would you like to change?'
      : 'Describe your business and what you want to manage…') +
    '"></textarea><div class="row between">' +
    (edit
      ? '<span></span>'
      : '<button type="button" id="ideas" aria-controls="inline"><svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"><path d="M9 17c0-4-4-4-4-9a7 7 0 1 1 14 0c0 5-4 5-4 9zM10 21h4"/></svg>Examples</button>') +
    '<button type="submit" class="primary">' +
    (edit ? 'Update app' : 'Build app') +
    ' ↑</button></div><div role="alert" class="error"></div></form>'
  );
}
function bindComposer(edit) {
  const form = $('.composer');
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
      const result=await api('apps/' + id + '/edit', { ...data, revision: app.revision, page });
      if(result.page)page=result.page;
      view = null;
      await render();
      $('#update-status').textContent='Changes saved.'
    } else {
      const heading=$('.hero h1');heading.textContent='Building your app…'
      $('textarea').readOnly=true
      try{location.replace('/builder/' + (await api('apps', data)).id)}
      catch(e){heading.textContent='What will you build?';$('textarea').readOnly=false;throw e}
    }
  });
}
async function home() {
  document.body.className = 'home';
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
    <main class="hero">
      <h1>What will you <em>build?</em></h1>
      ${composer()}
    </main>`;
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
        '<hr><button id="starter">Use Studio Desk template</button>' +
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
    $('#starter').onclick = start;
  };
  if ($('#signup')) $('#signup').onclick = () => login(null, 'sign-up');
  if($('#account'))$('#account').onclick=()=>login();
  if(location.hash==='#apps')$('#my-apps')?.click()
  const start = async () => {
    if (!profile) {
      closeSection();
      return login(start,'sign-in','template');
    }
    if ($('#starter')) $('#starter').disabled = true;
    try {
      location.assign('/builder/' + (await api('apps', { template: 'studio' })).id);
    } catch (e) {
      $('.composer .error').textContent = e.message;
      closeSection();
    }
  };
  bindComposer(false);
  if(profile){
    const draft=sessionStorage.getItem('builder-draft')
    const pending=sessionStorage.getItem('pending-build')
    sessionStorage.removeItem('pending-build')
    sessionStorage.removeItem('builder-draft')
    if(draft)$('textarea').value=draft
    if(location.hash==='#authenticated'){
      history.replaceState(null,'','/')
      const {intent,time}=JSON.parse(pending||'{}')
      if(Date.now()-time<1800000){
        if(intent==='template')return start()
        if(intent==='create' && draft)$('.composer').requestSubmit()
      }
    }
  }
  if (setup && needsSetup) login();
}
const records = (k) => app.rows.filter((r) => r.entity === k);
function recordForm(e, row) {
  const fields = e.fields
    .map((f) => {
      const v = row?.cells[f.key] ?? '',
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
    row ? 'Edit record' : 'New record',
    fields,
    'Save',
    async (cells, action) => {
      for (const f of e.fields)
        if (f.type === 'number' && cells[f.key] !== '') cells[f.key] = Number(cells[f.key]);

      await api(
        'apps/' + id + '/records',
        action === 'delete'
          ? { action, id: row.id, revision }
          : { action: 'save', entity: e.key, cells, id: row?.id, revision },
      );
      closeSection();
      await render();
    },
    !!row,
  );
}
function showPage() {
  const e = app.spec.entities.find((x) => x.key === page) || app.spec.entities[0];
  page = e.key;
  const rows = records(page),
    style = view || e.view;
  $('nav').innerHTML =
    '<h3>' +
    esc(app.spec.name) +
    '</h3>' +
    app.spec.entities
      .map(
        (t) =>
          '<button class="' +
          (t === e ? 'primary' : '') +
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
  $('.content').innerHTML =
    '<div class="row between"><h2>' +
    esc(e.label) +
    '</h2><div class="row"><button id="view" class="soft">' +
    (style === 'cards' ? 'Table' : 'Cards') +
    '</button><button id="new" class="primary">+ New record</button></div></div><input type="search" aria-label="Search records" placeholder="Search records"><div class="scroll"></div><div class="row between" id="pager"></div>';
  $('#new').onclick = () => recordForm(e);
  $('#view').onclick = () => {
    view = style === 'cards' ? 'table' : 'cards';
    showPage();
  };
  const titles = new Map(
    app.rows.map((r) => [r.id, r.cells[app.spec.entities.find((t) => t.key === r.entity).fields[0].key]]),
  );
  let column = 0,
    direction = 1;
  function list(offset = 0) {
    const term = $('input[type=search]').value.toLowerCase();
    const matches = rows
      .map((r) => ({
        id: r.id,
        values: e.fields.map((f) => (f.target ? titles.get(r.cells[f.key]) : r.cells[f.key])),
      }))
      .filter((r) => r.values.join(' ').toLowerCase().includes(term));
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
    const items = matches.slice(offset, offset + 25);
    $('#pager').innerHTML =
      matches.length > 25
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
    $('.scroll').innerHTML = !items.length
      ? '<div class="empty">' +
        (term ? 'No matches' : '<h3>No records yet</h3>Use New record to add your first entry.') +
        '</div>'
      : style === 'cards'
        ? '<div class="grid">' +
          items
            .map(
              (r) =>
                '<button class="card" data-id="' +
                r.id +
                '"><h3>' +
                esc(r.values[0]) +
                '</h3>' +
                r.values
                  .slice(1)
                  .map(
                    (v, i) =>
                      '<p><small>' + esc(e.fields[i + 1].label) + '</small> ' + esc(v ?? '—') + '</p>',
                  )
                  .join('') +
                '</button>',
            )
            .join('') +
          '</div>'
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
                '">Edit</button></td></tr>',
            )
            .join('') +
          '</tbody></table>';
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
          recordForm(
            e,
            rows.find((r) => r.id === b.dataset.id),
          )),
    );
  }
  $('input[type=search]').oninput = () => list();
  list();
}
async function render() {
  if (!profile) {
    root.innerHTML = '<header>' + logo + '<button id="signin">Sign in</button></header>';
    $('#signin').onclick = () => login();
    return login();
  }
  app = await api('apps/' + id);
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
      ? '<aside><h3>'+esc(app.spec.name)+'</h3>'+composer(true)+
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
    app.spec.layout +
    '"><nav></nav><div class="content"></div></section></main>';
  if (editing) {
    bindComposer(true);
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
