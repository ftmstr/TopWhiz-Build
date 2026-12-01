/** TUR90: CI-only signed metadata view; no external source access. */
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {join} from 'node:path';
import {createHash} from 'node:crypto';
export async function testNewsMetadata({browser,fixture,base,runtime,dir}){
 const expected=fixture.expectedMetadata[1],cases=[],images=[],requests=[];
 const q='?article='+encodeURIComponent(expected.articleId),full=q+'&metadata=1';
 const secure=r=>{const h=typeof r.headers==='function'?r.headers():Object.fromEntries(r.headers);return /no-store/.test(h['cache-control']||'')&&/noindex/.test(h['x-robots-tag']||'')&&["script-src 'none'","connect-src 'none'","form-action 'self'"].every(x=>(h['content-security-policy']||'').includes(x))};
 const request=async(name,query,status,reads)=>{
  const b=await fixture.reads(),r=await fetch(base+'/tpw-ci-interactive/tr'+query,{cache:'no-store'}),body=await r.text(),delta=(await fixture.reads())-b;
  assert.equal(r.status,status);assert.equal(body,'');assert.ok(secure(r));assert.equal(delta,reads);requests.push({name,status,reads:delta,pass:true});
 };
 await request('without-article','?metadata=1',400,0);
 await request('invalid-value',q+'&metadata=0',400,0);
 await request('duplicate',full+'&metadata=1',400,0);
 await request('mixed-story','?story=2-2&metadata=1',400,0);
 await request('unknown-article','?article=news_missing_1&metadata=1',404,1);
 await fixture.expire(true);try{await request('expired',full,503,1)}finally{await fixture.expire(false)}
 for(const [layout,width,height] of [['desktop',1920,1080],['mobile',390,844]])for(const lang of ['tr','en']){
  const page=await browser.newPage({viewport:{width,height},isMobile:layout==='mobile',hasTouch:layout==='mobile'}),external=[],errors=[];
  page.on('pageerror',e=>errors.push(e.message));page.on('dialog',d=>{errors.push('dialog');void d.dismiss()});
  await page.route('**/*',r=>{const u=new URL(r.request().url());if(u.origin!==base||!['/tpw-ci-interactive/tr','/tpw-ci-interactive/en','/tpw-ci-interactive/css'].includes(u.pathname)){external.push(u.href);return r.abort()}return r.continue()});
  try{
   const path='/tpw-ci-interactive/'+lang,root=page.locator('[data-dto-version]'),panel=page.locator('[data-tur90-metadata]');
   const start=await page.goto(base+path+q);assert.equal(start.status(),200);
   const checks={legacy:await root.getAttribute('data-dto-version')==='1.1'&&await panel.count()===0&&await page.locator('[data-metadata-absent=true]').count()===1};
   const href=await page.locator('#metadata-toggle').getAttribute('href');const b=await fixture.reads();
   const [r]=await Promise.all([page.waitForNavigation({waitUntil:'load'}),page.locator('#metadata-toggle').click()]);
   checks.fresh=r.status()===200&&(await fixture.reads())-b===1&&secure(r);
   checks.version=await root.getAttribute('data-dto-version')==='1.2'&&await root.getAttribute('data-generation')==='2'&&await panel.count()===1&&await page.locator('[data-metadata-absent=true]').count()===0;
   checks.identity=await page.locator('#article-id').textContent()===expected.articleId;
   const date=page.locator('#signed-published-at');checks.published=await date.textContent()===expected.metadata.publishedAt&&await date.getAttribute('datetime')===expected.metadata.publishedAt;
   checks.digest=await page.locator('#signed-source-digest').textContent()===expected.metadata.sourceDigest;
   const sources=await panel.locator('[data-source-type]').evaluateAll(els=>els.map(e=>({publisher:e.querySelector('[data-source-publisher]').textContent,url:e.querySelector('[data-source-url]').textContent,type:e.getAttribute('data-source-type'),rights:e.getAttribute('data-source-rights'),checkedAt:e.querySelector('[data-source-checked-at]').getAttribute('datetime')})));
   checks.sources=JSON.stringify(sources)===JSON.stringify(expected.metadata.sources);
   checks.rights=await panel.locator('[data-source-rights=LINK_ONLY]').count()===sources.length&&await panel.locator('a,img,video,audio,iframe,object,embed').count()===0&&await panel.locator('[data-source-limitation=true]').count()===1;
   checks.canonical=href===path+full&&page.url()===base+href&&await page.locator('#article-share').getAttribute('href')===href;
   const sizes=await page.evaluate(()=>({viewport:document.documentElement.clientWidth,scroll:document.documentElement.scrollWidth}));checks.layout=sizes.scroll<=sizes.viewport+1;
   const file='article-metadata-'+layout+'-'+lang+'.png';await page.evaluate(()=>scrollTo(0,0));await page.screenshot({path:join(dir,file),fullPage:true,animations:'disabled',caret:'initial'});const bytes=readFileSync(join(dir,file));images.push({file,bytes:bytes.length,sha256:createHash('sha256').update(bytes).digest('hex'),lang,width,height,layout:sizes,articleId:expected.articleId});
   checks.clean=external.length===0&&errors.length===0&&await page.locator('script,img,iframe,object,embed,[style]').count()===0&&await page.locator('[data-dp-state=DISABLED]').count()===1&&await root.getAttribute('data-category-filtering')==='false';
   const other=lang==='tr'?'en':'tr',before=await fixture.reads();
   const [lr]=await Promise.all([page.waitForNavigation({waitUntil:'load'}),page.locator('a[hreflang="'+other+'"]').click()]);
   checks.locale=lr.status()===200&&(await fixture.reads())-before===1&&await page.locator('html').getAttribute('lang')===other&&await root.getAttribute('data-dto-version')==='1.2'&&await page.locator('#signed-source-digest').textContent()===expected.metadata.sourceDigest&&await page.locator('#article-share').getAttribute('href')==='/tpw-ci-interactive/'+other+full;
   const [back]=await Promise.all([page.waitForNavigation({waitUntil:'load'}),page.locator('#metadata-toggle').click()]);
   checks.back=back.status()===200&&await root.getAttribute('data-dto-version')==='1.1'&&await panel.count()===0&&await page.locator('#article-id').textContent()===expected.articleId&&external.length===0&&errors.length===0;
   assert.equal(Object.keys(checks).length,13);assert.ok(Object.values(checks).every(Boolean),'TUR90_METADATA '+JSON.stringify(checks));cases.push({lang,width,height,articleId:expected.articleId,metadata:expected.metadata,checks});
  }finally{await page.close()}
 }
 assert.equal(cases.length,4);assert.equal(images.length,4);assert.equal(requests.length,6);const pass=cases.reduce((n,c)=>n+Object.values(c.checks).filter(Boolean).length,0)+requests.filter(r=>r.pass).length;assert.equal(pass,58);
 console.log('PASS TUR90 '+runtime+' signed metadata 58/58; 4 new PNG');
 return {pass,total:58,cases,requests,images,version:'1.2',sourceBytesExported:false,externalSourceFetch:'NONE',rights:'LINK_ONLY',release:'HARD_NO_GO'};
}
