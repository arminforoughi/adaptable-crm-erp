import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {runInNewContext} from 'node:vm';

test('Homepage has ten independently selected headline and background variants, stable per visit',async()=>{
  const source=await readFile(new URL('../web/builder.js',import.meta.url),'utf8');
  const variants=source.slice(source.indexOf('const headlines = ['),source.indexOf('let workos,'));
  const headlines=new Set<string>(), backgrounds=new Set<string>();
  for(let i=0;i<10;i++){
    const choices=[(i+.1)/10,((i+3)%10+.1)/10];
    let calls=0;
    const math=Object.create(Math);
    math.random=()=>{calls++;return choices.shift()!;};
    const result=JSON.parse(runInNewContext(variants+`;JSON.stringify({headlines,heroVariant,again:heroVariant})`,{Math:math}));
    assert.equal(result.headlines.length,10);
    assert.ok(result.headlines.every((headline:string)=>!headline.includes('<br>')));
    assert.equal(result.heroVariant.headline,result.headlines[i]);
    assert.equal(result.heroVariant.background,`/art/hero-${String(1+(i+3)%10).padStart(2,'0')}.svg`);
    assert.deepEqual(result.heroVariant,result.again);
    assert.equal(calls,2);
    headlines.add(result.heroVariant.headline);
    backgrounds.add(result.heroVariant.background);
  }
  assert.equal(headlines.size,10);
  assert.equal(backgrounds.size,10);
  const home=source.slice(source.indexOf('async function home()'),source.indexOf('const records ='));
  assert.ok(!home.includes('Math.random'));
  assert.ok(!home.includes('prompt-picks'));
  assert.ok(!home.includes('Customers, projects, inventory. Start with what matters to you.'));
  assert.ok(home.includes("$('#ideas').onclick"));
  assert.ok(home.includes("document.querySelectorAll('[data-prompt]')"));
  const html=await readFile(new URL('../web/builder.html',import.meta.url),'utf8');
  assert.doesNotMatch(html,/gradient\(/i);
  const headings=[...html.matchAll(/<h[123][^>]*>([\s\S]*?)<\/h[123]>/g)].map(m=>m[1]);
  assert.ok(headings.every(h=>!h.includes('<br>')));
  assert.ok(!html.includes('Not the scaffolding.'));
  assert.ok(source.includes('aria-label="Add data or files"'));
});
