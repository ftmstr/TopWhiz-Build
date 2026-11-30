/** TUR89 local synthetic current-article continuity. No product route or authority changes. */
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {join} from 'node:path';
import {createHash} from 'node:crypto';

export async function testNewsContinuity({browser,fixture,base,runtime,dir}){
 const beforeSource=fixture.expectedContinuityBefore, cases=[],images=[],requests=[],pages=[];
 const canonical=(lang)=>'/tpw-ci-interactive/'+lang+'?'+new URLSearchParams({article:beforeSource.articleId}).toString();
 const snapshot=async(page)=>{
  const root=page.locator('[data-generation][data-dto-version]');
  return {generation:Number(await root.getAttribute('data-generation')),version:await root.getAttribute('data-dto-version'),lang:await page.locator('html').getAttribute('lang'),articleId:await page.locator('#article-id').textContent(),documentSha256:await page.locator('#article-document-digest').textContent(),title:await page.locator('#story-title').textContent(),summary:await page.locator('#story-summary').textContent(),body:await page.locator('#story-body').textContent(),link:await page.locator('#article-share').getAttribute('href'),articleView:await page.locator('[data-article-view]').getAttribute('data-article-view')};
 };
 const matches=(view,source,lang,generation)=>view.generation===generation&&view.version==='1.1'&&view.lang===lang&&view.articleId===source.articleId&&view.documentSha256===source.documentSha256&&['title','summary','body'].every(k=>view[k]===source[lang][k])&&view.articleView===source.articleId&&view.link===canonical(lang);
 const headersOk=r=>{const h=r.headers();return /no-store/.test(h['cache-control']||'')&&/noindex/.test(h['x-robots-tag']||'')&&["script-src 'none'","connect-src 'none'","form-action 'self'"].every(d=>(h['content-security-policy']||'').includes(d))};
 // TUR89 first CI failure: aggregate clean=false with no component diagnostics.
 // Preserve every original condition; record counts and same-origin path classes,
 // not credentials, query strings, external host names or raw page error text.
 const cleanliness=async(page,external,errors)=>{
  const forbidden=await page.locator('script,img,iframe,object,embed,[style]').evaluateAll(els=>els.map(e=>({tag:e.tagName.toLowerCase(),inlineStyle:e.hasAttribute('style')})));
  const dp=await page.locator('[data-dp-state=DISABLED]').count();
  return {externalCount:external.length,blockedPaths:external.map(href=>{const u=new URL(href);return u.origin===base?u.pathname:'OFF_ORIGIN'}),pageErrorCount:errors.length,dialogCount:errors.filter(e=>e==='dialog').length,forbiddenCount:forbidden.length,forbidden,dp};
 };
 const isClean=d=>d.externalCount===0&&d.pageErrorCount===0&&d.forbiddenCount===0&&d.dp===1;
 const image=async(page,phase,layout,lang,width,height,view)=>{
  const size=await page.evaluate(()=>({viewport:document.documentElement.clientWidth,scroll:document.documentElement.scrollWidth}));
  const file='article-continuity-'+phase+'-'+layout+'-'+lang+'.png';
  await page.evaluate(()=>scrollTo(0,0));
  // Playwright's default caret hiding can leave an empty inline style on a checkbox.
  // Keep the original strict [style] acceptance; do not mutate or exempt DOM nodes.
  await page.screenshot({path:join(dir,file),fullPage:true,animations:'disabled',caret:'initial'});
  const bytes=readFileSync(join(dir,file));images.push({file,phase,lang,width,height,generation:view.generation,articleId:view.articleId,documentSha256:view.documentSha256,layout:size,bytes:bytes.length,sha256:createHash('sha256').update(bytes).digest('hex')});
  return size.scroll<=size.viewport+1;
 };
 try{
  for(const [layout,width,height] of [['desktop',1920,1080],['mobile',390,844]])for(const lang of ['tr','en']){
   const page=await browser.newPage({viewport:{width,height},isMobile:layout==='mobile',hasTouch:layout==='mobile'}),external=[],errors=[];
   pages.push({page,layout,width,height,lang,external,errors});
   page.on('pageerror',e=>errors.push(e.message));page.on('dialog',d=>{errors.push('dialog');void d.dismiss()});
   await page.route('**/*',r=>{const u=new URL(r.request().url());if(u.origin!==base||!['/tpw-ci-interactive/tr','/tpw-ci-interactive/en','/tpw-ci-interactive/css'].includes(u.pathname)){external.push(u.href);return r.abort()}return r.continue()});
   const start=await page.goto(base+'/tpw-ci-interactive/'+lang+'?story=2-2');assert.equal(start.status(),200);
   const href=await page.locator('#article-share').getAttribute('href');assert.equal(href,canonical(lang));
   const reads=await fixture.reads();
   const [response]=await Promise.all([page.waitForNavigation({waitUntil:'load'}),page.locator('#article-share').click()]);
   const old=await snapshot(page);
   const first={sourceBefore:matches(old,beforeSource,lang,2),firstRead:response.status()===200&&(await fixture.reads())-reads===1,firstHeaders:headersOk(response),firstLayout:await image(page,'before',layout,lang,width,height,old)};
   assert.ok(Object.values(first).every(Boolean),'TUR89_BEFORE '+JSON.stringify(first));
   const beforeClean=await cleanliness(page,external,errors);
   console.log('TUR89_CLEAN_BEFORE '+runtime+' '+layout+' '+lang+' '+JSON.stringify(beforeClean));
   assert.ok(isClean(beforeClean),'TUR89_BEFORE_CLEAN '+JSON.stringify(beforeClean));
   Object.assign(pages.at(-1),{old,href,first,beforeClean});
  }
  const afterSource=await fixture.advanceContinuity();
  assert.equal(afterSource.articleId,beforeSource.articleId);assert.notEqual(afterSource.documentSha256,beforeSource.documentSha256);
  for(const p of pages){
   const {page,lang,layout,width,height,old,href,first,external,errors}=p;
   const reads=await fixture.reads();
   // Reload the identical previously opened URL in the same browser page.
   const response=await page.reload({waitUntil:'load'}),current=await snapshot(page);
   const secondLayout=await image(page,'after',layout,lang,width,height,current);
   const afterClean=await cleanliness(page,external,errors);
   console.log('TUR89_CLEAN_AFTER '+runtime+' '+layout+' '+lang+' '+JSON.stringify(afterClean));
   const checks={...first,
    sameUrl:page.url()===base+href&&current.link===href,
    secondRead:response.status()===200&&(await fixture.reads())-reads===1,
    secondHeaders:headersOk(response),
    sourceAfter:matches(current,afterSource,lang,3),
    sameIdentity:old.articleId===current.articleId,
    changedDigest:old.documentSha256!==current.documentSha256,
    changedText:['title','summary','body'].every(k=>old[k]!==current[k]),
    secondLayout,
    clean:isClean(afterClean)
   };
   assert.equal(Object.keys(checks).length,13);assert.ok(Object.values(checks).every(Boolean),'TUR89_CONTINUITY '+JSON.stringify(checks));
   cases.push({lang,width,height,href,before:old,after:current,cleanDiagnostics:{before:p.beforeClean,after:afterClean},checks});
  }
  // The retained article moved from original position 2 to 1. The old
  // position must not resolve, whereas the current position resolves to it.
  for(const lang of ['tr','en'])for(const [position,status] of [['2-2',404],['3-1',200]]){
   const reads=await fixture.reads();
   const r=await fetch(base+'/tpw-ci-interactive/'+lang+'?story='+position,{cache:'no-store'});
   const body=await r.text(),delta=(await fixture.reads())-reads;
   const secure=/no-store/.test(r.headers.get('cache-control')||'')&&/noindex/.test(r.headers.get('x-robots-tag')||'')&&["script-src 'none'","connect-src 'none'","form-action 'self'"].every(d=>(r.headers.get('content-security-policy')||'').includes(d));
   const pass=r.status===status&&delta===1&&secure&&(status===404?body==='':body.includes('data-story-position="3-1"')&&body.includes(afterSource.articleId)&&body.includes(afterSource.documentSha256));
   assert.ok(pass,'TUR89_POSITION '+lang+' '+position);
   requests.push({lang,position,status,reads:delta,pass});
  }
  assert.equal(cases.length,4);assert.equal(images.length,8);assert.equal(requests.length,4);
  const pass=cases.reduce((n,c)=>n+Object.values(c.checks).filter(Boolean).length,0)+requests.filter(r=>r.pass).length;assert.equal(pass,56);
  console.log('PASS TUR89 '+runtime+' same signed article identity across generations 2/3 56/56; 8 new PNG');
  return {pass,total:56,cases,requests,images,sourceBefore:beforeSource,sourceAfter:afterSource,identity:'SAME_ORIGINAL_SIGNED_ID_TWO_SYNTHETIC_GENERATIONS',revision:'DOCUMENT_SHA256_NOT_REVISION_CHAIN',history:'NOT_IMPLEMENTED',sourceBytesExported:false};
 }finally{for(const p of pages)await p.page.close()}
}
