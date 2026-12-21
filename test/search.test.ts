import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {Script, runInNewContext} from 'node:vm';

test('Workspace search respects hidden modules, includes schedules and stops at seven matches', async()=>{
  const html=await readFile(new URL('../index.html',import.meta.url),'utf8');
  const source=html.slice(html.lastIndexOf('<script>')+8,html.lastIndexOf('</script>'));
  new Script(source);
  const hits={innerHTML:''};
  const data={
    contacts:[{id:'a',org:'Studio',name:'Sam'}],
    events:[{id:'b',title:'Review',who:'Sam'}],
    deals:[{id:'c',title:'Sam private'}]
  };
  const search=runInNewContext(source.slice(source.indexOf('function searchRecords'),source.indexOf("document.addEventListener('keydown'"))+';searchRecords',{
    $:()=>hits,D:()=>data,mods:()=>['contacts','schedule'],W:String,esc:String,
    OF:{deal:'deals',contact:'contacts',event:'schedule'},LIST:{deal:'deals',contact:'contacts',event:'events'}
  });
  search(' SAM ');
  assert.match(hits.innerHTML,/Studio.*Sam.*Review/);
  assert.doesNotMatch(hits.innerHTML,/private/);
  search('missing');
  assert.match(hits.innerHTML,/No matches/);
  search(' ');
  assert.equal(hits.innerHTML,'');
  data.contacts=Array(7).fill(data.contacts[0]);
  Object.defineProperty(data,'events',{get(){throw Error('unexpected extra scan')}});
  search('sam');
  assert.equal(hits.innerHTML.match(/<button/g)?.length,7);
});
