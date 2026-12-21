import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {openDb} from '../server/db.ts';
import {buildApp} from '../server/app.ts';

test('Public SEO metadata is crawlable, shareable and keeps private pages out of search',async()=>{
  const db=await openDb({});
  const app=await buildApp({db,appUrl:'https://tellbase.app',setupToken:''});
  try{
    const home=await app.inject('/');
    assert.equal(home.statusCode,200);
    assert.match(home.body,/<title>Tellbase — Build business apps with AI<\/title>/);
    assert.match(home.body,/name="description" content="Turn a prompt into a private business app/);
    for(const [property,value] of [['og:site_name','Tellbase'],['og:url','https://tellbase.app/'],['og:image','https://tellbase.app/og.jpg'],['og:image:type','image/jpeg'],['og:image:width','1200'],['og:image:height','630']]){
      assert.ok(home.body.includes(`property="${property}" content="${value}"`));
    }
    assert.match(home.body,/name="twitter:card" content="summary_large_image"/);
    assert.match(home.body,/rel="canonical" href="https:\/\/tellbase.app\/"/);
    const json=home.body.match(/<script type="application\/ld\+json">([^<]+)<\/script>/)![1];
    const schema=JSON.parse(json);
    assert.equal(schema['@context'],'https://schema.org');
    assert.deepEqual(schema['@graph'].map((x:{'@type':string})=>x['@type']),['Organization','WebSite','SoftwareApplication']);
    assert.ok(home.headers['content-security-policy']!.includes(`'sha256-${createHash('sha256').update(json).digest('base64')}'`));
    assert.match(home.body,/<main class="hero"><h1>What will you/);
    assert.equal(home.headers['x-robots-tag'],undefined);
    assert.match(home.headers['cache-control']!,/no-store, no-transform/);
    for(const route of ['/login','/profile','/builder/00000000-0000-4000-8000-000000000000','/app/00000000-0000-4000-8000-000000000000']){
      const r=await app.inject(route);
      assert.equal(r.headers['x-robots-tag'],'noindex, nofollow');
      assert.match(r.body,/name="robots" content="noindex, nofollow"/);
    }
    const robots=await app.inject('/robots.txt');
    assert.match(robots.body,/Disallow: \/app\//);
    assert.match(robots.body,/Sitemap: https:\/\/tellbase.app\/sitemap.xml/);
    const sitemap=await app.inject('/sitemap.xml');
    assert.match(sitemap.headers['content-type']!,/application\/xml/);
    assert.match(sitemap.body,/<loc>https:\/\/tellbase.app\/<\/loc>/);
    assert.equal((sitemap.body.match(/<loc>/g)||[]).length,1);
    const image=await app.inject('/og.jpg');
    assert.equal(image.statusCode,200);
    assert.match(image.headers['content-type']!,/image\/jpeg/);
    assert.deepEqual([...image.rawPayload.subarray(0,2)],[255,216]);
  }finally{await app.close();await db.close();}
});
