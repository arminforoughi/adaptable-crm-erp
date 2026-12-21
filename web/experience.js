// Generated app controls. The server supplies the view catalog and validates every saved binding.
function pageFields(entity) {
  const {fields,ui={}} = entity;
  const byKey = key => fields.find(f=>f.key===key);
  const date = byKey(ui.date) || fields.find(f=>f.type==='date' && f.key!==ui.end);
  return {
    group:byKey(ui.group) || fields.find(f=>f.type==='select'),
    date, end:byKey(ui.end) || fields.find(f=>f.type==='date' && f!==date),
    amount:byKey(ui.amount), quantity:byKey(ui.quantity), minimum:byKey(ui.minimum),
  };
}

function availableViews(entity) {
  const bound = pageFields(entity);
  const all=Object.keys(app.catalog.components).filter(k=>app.catalog.components[k].requires.every(role=>bound[role]));
  return entity.ui?.views ? [...new Set([entity.view,...entity.ui.views])].filter(k=>all.includes(k)) : all;
}

function viewIcon(mode) {
  const paths={
    table:'M2 3h16v14H2zM2 8h16M2 12.5h16M8 8v9',
    cards:'M2 2h6v6H2zM12 2h6v6h-6zM2 12h6v6H2zM12 12h6v6h-6z',
    board:'M2 3h4v14H2zM8 3h4v8H8zM14 3h4v11h-4z',
    calendar:'M2 4h16v14H2zM2 8h16M6 2v4M14 2v4M6 12h2M12 12h2',
    queue:'M7 5h11M7 10h11M7 15h11M2 5h1M2 10h1M2 15h1',
    timeline:'M2 3v14M5 4h6v2H5zM9 9h8v2H9zM6 14h8v2H6z',
    ledger:'M4 2h13v16H4zM2 6h4M2 10h4M2 14h4M9 6h5M9 10h5',
    stock:'M2 6l8-4 8 4v9l-8 4-8-4zM2 6l8 4 8-4M10 10v9M6 4l8 4',
  };
  return `<svg aria-hidden="true" width="15" height="15" viewBox="0 0 20 20" stroke="currentColor" fill="none" stroke-width="1.5" stroke-linejoin="round"><path d="${paths[mode]}"/></svg>`;
}

function selectOptions(entries, value) {
  return entries.map(([key,label])=>`<option value="${esc(key)}" ${key===value?'selected':''}>${esc(label)}</option>`).join('');
}

// Show the effective changes, including settings inherited by a partial Nexus patch.
function designChanges(before,after) {
  const changes=[];
  const pageName=(spec,k)=>spec.entities.find(e=>e.key===k)?.label || 'Overview';
  const ordered=spec=>spec.entities.map(e=>e.key).join();
  for (const [key,label] of Object.entries({name:'App name',theme:'Style',layout:'Navigation',accent:'Accent'}))
    if (before[key]!==after[key]) changes.push(`${label} → ${after[key]}`);
  if (before.start!==after.start) changes.push('Open on '+pageName(after,after.start));
  if (ordered(before)!==ordered(after)) changes.push('Navigation order → '+after.entities.map(e=>e.label).join(', '));
  if (before.dashboard?.join()!==after.dashboard?.join())
    changes.push('Overview → '+after.dashboard.map(k=>app.catalog.blocks[k]).join(', '));
  for (const e of after.entities) {
    const old=before.entities.find(t=>t.key===e.key);
    if (!old) changes.push('Add '+e.label+' in '+e.view+' view');
    else {
      if (old.label!==e.label) changes.push('Rename '+old.label+' to '+e.label);
      if (old.view!==e.view) changes.push(e.label+' → '+e.view+' view');
      for (const f of e.fields) {
        const was=old.fields.find(t=>t.key===f.key);
        if (!was) changes.push('Add '+f.label+' to '+e.label);
        else {
          if (f.label!==was.label) changes.push(e.label+' · '+was.label+' → '+f.label);
          const added=f.options?.filter(o=>!was.options.includes(o));
          if (added?.length) changes.push(e.label+' · '+f.label+' adds '+added.join(', '));
        }
      }
    }
    for (const [role,value] of Object.entries(e.ui||{})) {
      if (JSON.stringify(value)===JSON.stringify(old?.ui?.[role])) continue;
      const label=app.catalog.bindings[role]?.label || {open:'Record opening',addLabel:'Create button',highlights:'Highlights',views:'View shortcuts'}[role];
      const fieldName=k=>e.fields.find(f=>f.key===k)?.label;
      const shown=role==='highlights'?value.map(fieldName).join(', '):role==='views'?value.join(', '):app.catalog.bindings[role]?fieldName(value):value;
      changes.push(e.label+' · '+label+' → '+(shown || 'Default'));
    }
  }
  return changes.length ? '<h3>Design changes</h3><ul>'+changes.map(change=>'<li>'+esc(change)+'</li>').join('')+'</ul>' : '<p>Design stays the same.</p>';
}

function customize() {
  const {spec,catalog,revision}=app;
  const {components,bindings,blocks,themes}=catalog;
  const e=spec.entities.find(t=>t.key===page);
  const ui=e?.ui || {};
  const select=(name,label,entries,value)=>`<label>${esc(label)}<select name="${name}">${selectOptions(entries,value)}</select></label>`;
  const choices=role=>e.fields.filter(f=>f.type===bindings[role].type && !(f.type==='number' && f.unique));
  function workflowSettings() {
    const modes=Object.entries(components).filter(([,c])=>c.requires.every(role=>choices(role).length >= (role==='end'?2:1)));
    const fields=Object.entries(bindings).map(([role,b])=>{
      const options=choices(role);
      if (!options.length || (['end','minimum'].includes(role) && options.length<2)) return '';
      return select(role,b.label,[['',b.type==='number'?'None':'Automatic'],...options.map(f=>[f.key,f.label])],ui[role]||'');
    });
    const keys=ui.highlights || [];
    const rest=e.fields.slice(1).filter(f=>!keys.includes(f.key)).map(f=>f.key);
    return `<h3>${esc(e.label)}</h3>
      <div class="setting-grid">
      ${select('view','Default view',modes.map(([k,c])=>[k,c.label]),e.view)}
      ${select('open','Open records in',[['edit','Edit form'],['profile','Profile with related records']],ui.open||'edit')}
      </div>
      <p id="workflow-help"></p>
      <fieldset><legend>View shortcuts</legend>
        <small>The default view stays visible. Choose additional ways to work with these records.</small>
        <div class="picker">${modes.map(([key,c])=>`<label><input type="checkbox" name="shortcut" value="${key}" ${availableViews(e).includes(key)?'checked':''}>${c.label}</label>`).join('')}</div>
      </fieldset>
      <label>New record button<input name="addLabel" maxlength="60" placeholder="New record" value="${esc(ui.addLabel)}"></label>
      <div class="setting-grid">${fields.join('')}</div>
      ${rest.length || keys.length ? `<fieldset><legend>Card and list highlights</legend>
      <small>Choose up to six. Leave empty for automatic selection.</small>
      <div class="picker">${[...keys,...rest].map(key=>`<label><input name="highlight" type="checkbox" value="${key}" ${keys.includes(key)?'checked':''}>${esc(e.fields.find(f=>f.key===key).label)}</label>`).join('')}</div></fieldset>` : ''}`;
  }
  const dashboard=spec.dashboard || Object.keys(blocks);
  const order=[...new Set([...dashboard,...Object.keys(blocks)])];
  const settings=`<label>App name<input name="name" value="${esc(spec.name)}" required maxlength="60"></label>
    <div class="setting-grid">
      ${select('theme','Style',Object.entries(themes),spec.theme || 'classic')}
      <label>Accent<input type="color" name="accent" value="${spec.accent}"></label>
      ${select('layout','Navigation',[['side','Sidebar'],['top','Top bar']],spec.layout)}
      ${select('start','Open app on',[['','Overview'],...spec.entities.map(t=>[t.key,t.label])],spec.start || '')}
    </div>
    <fieldset><legend>Overview sections</legend>
      <small>Choose sections and move them into order. Charts and figures appear when data is available.</small>
      <div id="block-list">${order.map(k=>`<div class="row between">
        <label><input name="block" type="checkbox" value="${k}" ${dashboard.includes(k)?'checked':''}>${blocks[k]}</label>
        <span><button type="button" data-move="-1" aria-label="Move ${blocks[k]} up">↑</button><button type="button" data-move="1" aria-label="Move ${blocks[k]} down">↓</button></span>
      </div>`).join('')}</div>
    </fieldset>`;
  inlineForm('Customize', (e ? workflowSettings()+`<details><summary>App appearance and overview</summary>${settings}</details>` :
    '<p>Open a page and choose Customize to change its workflow.</p>'+settings), 'Save design', async data=>{
    const selected=name=>[...form.querySelectorAll(`[name="${name}"]:checked`)].map(el=>el.value);
    const dashboard=selected('block');
    if (!dashboard.length) throw Error('Choose at least one overview section.');
    const change={name:data.name,accent:data.accent,layout:data.layout,theme:data.theme,start:data.start||null,dashboard};
    if (e) {
      const highlights=selected('highlight');
      if (highlights.length>6) throw Error('Choose up to six highlights.');
      const next={open:data.open,views:selected('shortcut').filter(k=>k!==data.view)};
      if (highlights.length) next.highlights=highlights;
      if (data.addLabel.trim()) next.addLabel=data.addLabel.trim();
      for (const role of Object.keys(bindings)) if (data[role]) next[role]=data[role];
      change.pages=[{key:e.key,view:data.view,ui:next}];
    }
    await api('apps/'+id+'/edit',{revision,customize:change});
    view=null;
    await render();
    $('#update-status').textContent='Design saved.';
  });
  const form=$('#inline form');
  form.className='design-settings';
  form.querySelectorAll('[data-move]').forEach(button=>button.onclick=()=>{
    const row=button.closest('.row');
    if (button.dataset.move==='1') row.nextElementSibling?.after(row);
    else row.previousElementSibling?.before(row);
    button.focus();
  });
  form.addEventListener('invalid',event=>{
    const group=event.target.closest('details');
    if (group) group.open=true;
  },true);
  if (e) {
    const picker=form.elements.namedItem('view');
    const shortcuts=[...form.querySelectorAll('[name=shortcut]')];
    picker.onchange=()=>{
      const required=new Set();
      for (const box of shortcuts) {
        box.disabled=box.value===picker.value;
        if (box.disabled) box.checked=true;
        if (box.checked) for (const role of components[box.value].requires)
          if (bindings[role].type==='number') required.add(role);
      }
      $('#workflow-help').textContent=components[picker.value].workflow;
      for (const role of Object.keys(bindings)) {
        const input=form.elements.namedItem(role);
        if (input) input.required=required.has(role);
      }
    };
    shortcuts.forEach(box=>box.onchange=picker.onchange);
    picker.onchange();
  }
}

function openRecord(e,row) {
  if (e.ui?.open==='profile') return recordProfile(e,row);
  recordForm(e,row);
}

function recordProfile(e,row,back) {
  const title = (entity,r)=>r.cells[entity.fields[0].key];
  const profile = ()=>recordProfile(e,row,back);
  const links=[];
  const link=(entity,r)=>{
    const index=links.push(()=>recordProfile(entity,r,profile))-1;
    return `<button class="record-link" data-related="${index}">${esc(title(entity,r))} ↗</button>`;
  };
  const details=e.fields.slice(1).map(f=>{
    const value=row.cells[f.key];
    const target=f.target && app.spec.entities.find(t=>t.key===f.target);
    const parent=target && app.rows.find(r=>r.id===value);
    return `<div><dt>${esc(f.label)}</dt><dd>${parent ? link(target,parent) : esc(value??'—')}</dd></div>`;
  }).join('');
  const related=app.spec.entities.flatMap(t=>t.fields.filter(f=>f.target===e.key).map(f=>{
    const rows=records(t.key).filter(r=>r.cells[f.key]===row.id);
    const index=links.push(()=>recordForm(t,null,{[f.key]:row.id},profile))-1;
    return `<section><div class="row between"><h3>${esc(t.label)} · ${rows.length}</h3>
      <button class="soft" data-related="${index}">+ ${esc(t.ui?.addLabel || t.label)}</button></div>
      <small>Linked through ${esc(f.label)}</small>
      <div class="related-list">${rows.map(r=>link(t,r)).join('')}</div></section>`;
  })).join('');
  const files=app.files.filter(f=>f.record_id===row.id);
  section(title(e,row),`<div class="row between"><span>${esc(e.label)}</span><button class="primary" id="edit-profile">Edit record</button></div>
    <dl class="profile-data">${details}</dl>${related}
    ${files.length?`<section><h3>Attachments</h3>${files.map((f,i)=>`<button data-file="${i}">↓ ${esc(f.filename)}</button>`).join('')}<p class="error" role="alert"></p></section>`:''}`);
  if (back) $('#back-section').onclick=back;
  $('#edit-profile').onclick=()=>recordForm(e,row,{},profile);
  document.querySelectorAll('[data-related]').forEach(b=>b.onclick=links[b.dataset.related]);
  document.querySelectorAll('[data-file]').forEach(b=>b.onclick=()=>downloadAttachment(files[b.dataset.file],$('#inline')));
}

// All list renderers receive resolved reference titles. Only original cells are used for writes.
function summaryFields(e,r,exclude=[],limit=3) {
  const keys=e.ui?.highlights || e.fields.slice(1).map(f=>f.key);
  return keys.map(key=>e.fields.findIndex(f=>f.key===key))
    .filter(i=>i>0 && !exclude.includes(i) && r.values[i]!=null && r.values[i]!=='')
    .slice(0,e.ui?.highlights ? 6 : limit)
    .map(i=>`<small>${esc(e.fields[i].label)} · ${esc(r.values[i])}</small>`).join('');
}
const displayNumber = new Intl.NumberFormat(undefined,{maximumFractionDigits:4});
function fieldSum(items,index) {
  const values=items.map(r=>r.values[index]).filter(v=>typeof v==='number');
  return {count:values.length,total:values.reduce((n,v)=>n+v,0)};
}
function statusPicker(e,r,group) {
  const f=e.fields[group];
  const choices=f.options.map(x=>[x,x]);
  if (!f.required) choices.unshift(['','Unspecified']);
  return `<select data-stage="${r.id}" aria-label="${esc(f.label)} for ${esc(r.values[0])}">${selectOptions(choices,r.values[group]||'')}</select>`;
}
function boardMarkup(e,matches,group,amount,filters) {
  const field=e.fields[group];
  const lanes=new Map(field.options.map(option=>[option,[]]));
  for (const record of matches) {
    const key=record.values[group] || '';
    if (!lanes.has(key)) lanes.set(key,[]);
    lanes.get(key).push(record);
  }
  return `<div class="workflow">${[...lanes].filter(([key])=>!filters.has(group) || key===filters.get(group)).map(([label,items])=>{
    const sum=fieldSum(items,amount);
    return `<section data-drop="${esc(label)}">
      <h3>${esc(label||'Unspecified')} · ${items.length}
        ${amount>=0?`<small>${esc(e.fields[amount].label)} · ${displayNumber.format(sum.total)}</small>`:''}</h3>
      <button class="lane-add" data-lane="${esc(label)}">+ ${esc(e.ui?.addLabel || 'Add record')}</button>
      ${items.map(r=>`<article draggable="true" data-drag="${r.id}">
        <button data-id="${r.id}"><b>${esc(r.values[0])}</b>${summaryFields(e,r,[group])}</button>
        ${statusPicker(e,r,group)}
      </article>`).join('')}
    </section>`;
  }).join('')}</div>`;
}

function queueMarkup(e,items,group,date) {
  return `<div class="work-list">${items.map(r=>`<article>
    <button data-id="${r.id}"><b>${esc(r.values[0])}</b>${summaryFields(e,r,[group,date])}</button>
    ${r.values[date]?`<time>${esc(r.values[date])}</time>`:''}
    ${statusPicker(e,r,group)}
  </article>`).join('')}</div>`;
}

function timelineMarkup(e,items,start,end) {
  const day=value=>Date.parse(value)/86400000;
  const ranges=items.map(r=>[day(r.values[start]),day(r.values[end])]);
  const points=ranges.flat().filter(Number.isFinite);
  const first=Math.min(...points),last=Math.max(...points);
  const span=last-first+1;
  const key=day=>new Date(day*86400000).toISOString().slice(0,10);
  return `<div class="timeline">
    ${points.length?`<div class="row between"><time>${key(first)}</time><small>Visible date range</small><time>${key(last)}</time></div>`:''}
    ${items.map((r,i)=>{
      const [from,to]=ranges[i];
      const complete=Number.isFinite(from)&&Number.isFinite(to);
      const bar=complete && from<=to ? `<span class="track"><span style="margin-left:${100*(from-first)/span}%;width:${100*(to-from+1)/span}%"></span></span>` : '';
      return `<button data-id="${r.id}"><span class="row between"><b>${esc(r.values[0])}</b>
        <span>${esc(r.values[start]||'No start')} → ${esc(r.values[end]||'No finish')}${complete&&from>to?' · Check dates':''}</span></span>
        ${summaryFields(e,r,[start,end],2)}${bar}</button>`;
    }).join('')}</div>`;
}

function isLow(value,minimum) {
  return typeof value==='number' && typeof minimum==='number' && value<=minimum;
}
function stockMarkup(e,items,quantity,minimum) {
  return `<div class="work-list stock-list">${items.map(r=>{
    const count=r.values[quantity], min=r.values[minimum];
    const low=isLow(count,min);
    const step=(delta,label)=>`<button data-item="${r.id}" data-step="${delta}" aria-label="${label} ${esc(r.values[0])}"
      ${count==null || count+delta<(e.fields[quantity].min??-Infinity)?'disabled':''}>${delta>0?'+':'−'}</button>`;
    return `<article><button data-id="${r.id}"><b>${esc(r.values[0])}</b>${summaryFields(e,r,[quantity,minimum])}</button>
      ${min!=null?`<small class="${low?'low':''}">${low?'Reorder':'Minimum'} · ${esc(min)}</small>`:''}
      <div class="stepper">${step(-1,'Decrease')}<strong>${count??'—'}</strong>${step(1,'Increase')}</div></article>`;
  }).join('')}</div>`;
}
function workflowSummary(e,style,matches,indices) {
  const {quantity,minimum,amount,group}=indices;
  if (style==='stock') {
    const {total}=fieldSum(matches,quantity);
    const low=matches.filter(r=>isLow(r.values[quantity],r.values[minimum])).length;
    return `<div class="row summary-strip"><strong>${esc(e.fields[quantity].label)} · ${displayNumber.format(total)}</strong>
      ${minimum>=0?`<button class="soft" data-low aria-pressed="${!!browse.low}">Reorder · ${low}</button>`:''}</div>`;
  }
  if (style==='ledger') {
    const {count,total}=fieldSum(matches,amount);
    return `<div class="row summary-strip"><strong>${esc(e.fields[amount].label)} · ${displayNumber.format(total)}</strong>
      <span>Average · ${count?displayNumber.format(total/count):'—'}</span><span>${count} values</span></div>`;
  }
  if (style==='queue') {
    const f=e.fields[group];
    return `<div class="row summary-strip">${f.options.map((label,i)=>`<button class="soft" data-choice="${i}" aria-pressed="${browse.filters.get(group)===label}">${esc(label)} · ${matches.filter(r=>r.values[group]===label).length}</button>`).join('')}</div>`;
  }
  return '';
}

function bindWorkflow(e,indices,list) {
  const container=$('.scroll');
  const {group,quantity}=indices;
  container.querySelectorAll('[data-choice]').forEach(b=>b.onclick=()=>{
    const choice=e.fields[group].options[Number(b.dataset.choice)];
    if (browse.filters.get(group)===choice) browse.filters.delete(group);
    else browse.filters.set(group,choice);
    showPage();
  });
  const low=container.querySelector('[data-low]');
  if (low) low.onclick=()=>{browse.low=!browse.low;list()};
  let pending=false;
  async function save(record,index,value) {
    const row=app.rows.find(r=>r.id===record && r.entity===e.key);
    const key=e.fields[index].key;
    if (!row || pending || (row.cells[key]??'')===value) return;
    const status=$('#action-status');
    const left=container.scrollLeft;
    const active=container.contains(document.activeElement)?document.activeElement:null;
    const selector=active?.dataset.stage ? '[data-stage="'+record+'"]' :
      active?.dataset.step ? '[data-item="'+record+'"][data-step="'+active.dataset.step+'"]' : '';
    pending=true;
    status.textContent='Saving…';
    container.inert=true;
    try {
      await api('apps/'+id+'/records',{action:'save',entity:e.key,revision:app.revision,id:row.id,cells:{...row.cells,[key]:value}});
      await render();
      if (page===e.key) {
        $('.scroll').scrollLeft=left;
        if (selector) ($(selector) || $('.record-tools input')).focus({preventScroll:true});
        $('#action-status').textContent=e.fields[index].label+' updated.';
      }
    } catch (error) {
      status.textContent=error.message;
      if (container.isConnected) list(browse.offset);
    } finally {
      pending=false;
      container.inert=false;
    }
  }
  container.querySelectorAll('[data-stage]').forEach(el=>el.onchange=()=>save(el.dataset.stage,group,el.value));
  container.querySelectorAll('[data-step]').forEach(el=>el.onclick=()=>{
    const row=app.rows.find(r=>r.id===el.dataset.item);
    const value=row.cells[e.fields[quantity].key]+Number(el.dataset.step);
    if (Number.isFinite(value)) save(row.id,quantity,value);
  });
  let dragged;
  container.querySelectorAll('[data-drag]').forEach(card=>{
    card.ondragstart=event=>{
      dragged=card.dataset.drag;
      event.dataTransfer.setData('text/plain',dragged);
      event.dataTransfer.effectAllowed='move';
    };
    card.ondragend=()=>{
      dragged=null;
      container.querySelectorAll('.drop-target').forEach(el=>el.classList.remove('drop-target'));
    };
  });
  container.querySelectorAll('[data-drop]').forEach(lane=>{
    lane.ondragover=event=>{
      if (!dragged) return;
      event.preventDefault();
      lane.classList.add('drop-target');
    };
    lane.ondragleave=event=>{
      if (!lane.contains(event.relatedTarget)) lane.classList.remove('drop-target');
    };
    lane.ondrop=event=>{
      if (!dragged) return;
      event.preventDefault();
      lane.classList.remove('drop-target');
      save(dragged,group,lane.dataset.drop);
    };
  });
}
