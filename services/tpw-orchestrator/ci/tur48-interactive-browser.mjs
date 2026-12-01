import assert from 'node:assert/strict';
import {mkdirSync,readFileSync,writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {createHash} from 'node:crypto';
export async function testInteractive({browser,fixture,base,runtime,dir,sha,token}){
 mkdirSync(dir,{recursive:true});const evidence=[],tur84=[],tur85=[],detailEvidence=[],detailRequests=[],tur86=[],compareEvidence=[],tur87=[],newsEvidence=[],newsRequests=[],tur88=[],identityEvidence=[],identityRequests=[],path=base+'/tpw-ci-interactive/tr';
 const checked=async (query,status=200)=>{
  const r=await fetch(path+query,{cache:'no-store',headers:{Authorization:'Bearer client-controlled','X-TPW-CI-View':'left=client-controlled'}});
  assert.equal(r.status,status);assert.match(r.headers.get('cache-control')||'',/no-store/);assert.match(r.headers.get('x-robots-tag')||'',/noindex/);
  const csp=r.headers.get('content-security-policy')||'';for(const directive of ["script-src 'none'","connect-src 'none'","form-action 'self'"])assert.ok(csp.includes(directive));
  const html=await r.text();if(status!==200)assert.equal(html,'');else assert.ok(!html.includes(token)&&!html.includes('proof_json'));return html
 };
 const initial=await checked('');assert.match(initial,/data-interactive="server-get"/);
 // TUR49: the prior anonymous negative loop received HTTP 200 instead of 400.
 // Record each synthetic case independently, without logging query values or credentials.
 const negativeCases=[
  ['generation','?generation=1'],['duplicate','?news=a&news=b'],['category','?category=tech'],
  ['dto','?dto=x'],['invalid-id','?left=x'],['nul','?news=%00'],['malformed-percent','?news=%ZZ'],
  ['invalid-diff','?diff=2'],['overlength','?news='+('x'.repeat(81))],
  ['encoded-malformed-news','?news=%25ZZ'],['encoded-malformed-phone','?phone=%25ZZ'],
  ['incomplete-percent','?news=%'],['encoded-incomplete-percent','?phone=%25'],
  ['short-percent','?news=%2'],['encoded-short-percent','?phone=%252']
 ];
 const failures=[];
 for(const [name,q] of negativeCases){
  const before=(await fixture.reads());
  const res=await fetch(path+q,{cache:'no-store',headers:{Authorization:'Bearer client-controlled','X-TPW-CI-View':'left=client-controlled'}});
  const body=await res.text(),reads=(await fixture.reads())-before;
  const csp=res.headers.get('content-security-policy')||'';
  const secure=/no-store/.test(res.headers.get('cache-control')||'')&&/noindex/.test(res.headers.get('x-robots-tag')||'')&&["script-src 'none'","connect-src 'none'","form-action 'self'"].every(d=>csp.includes(d));
  const ok=res.status===400&&body.length===0&&reads===0&&secure;
  console.log('TUR49 query case '+runtime+' '+name+' status='+res.status+' bodyBytes='+Buffer.byteLength(body)+' reads='+reads+' securityHeaders='+secure);
  if(!ok)failures.push(name);
 }
 assert.deepEqual(failures,[],'INTERACTIVE_NEGATIVE_QUERY_CASES');
 for(const [name,q] of [['valid-encoded-unicode','?news=%C4%B0stanbul'],['literal-complete-percent-triplet','?phone=%2520']]){
  const before=(await fixture.reads());await checked(q);assert.equal((await fixture.reads())-before,1);
  console.log('PASS TUR50 '+runtime+' '+name+' one verified read');
 }
 await checked('?left='+('a'.repeat(64))+'&right='+('a'.repeat(64)),400);
 const unknownBefore=(await fixture.reads());await checked('?left='+('a'.repeat(64))+'&right='+('b'.repeat(64)),400);assert.equal((await fixture.reads())-unknownBefore,1);
 const badDevice=[["malformed","?device=invalid",400,0],["empty","?device=",400,0],["duplicate","?device="+("a".repeat(64))+"&device="+("a".repeat(64)),400,0],["unknown","?device="+("0".repeat(64)),404,1]];
 for(const [name,query,status,reads] of badDevice){const before=await fixture.reads();await checked(query,status);assert.equal((await fixture.reads())-before,reads);detailRequests.push({name,status,reads,pass:true})}
 const invalidStory=[['malformed','?story=invalid',400,0],['empty','?story=',400,0],['zero','?story=2-0',400,0],['duplicate','?story=2-1&story=2-2',400,0],['mixed','?story=2-1&device='+('a'.repeat(64)),400,0],['stale-generation','?story=1-1',404,1],['missing-position','?story=2-30',404,1]];
 for(const [name,query,status,reads] of invalidStory){const before=await fixture.reads();await checked(query,status);assert.equal((await fixture.reads())-before,reads);newsRequests.push({name,status,reads,pass:true})}
 const invalidIdentity=[['malformed','?article=bad',400,0],['duplicate','?article=news_missing_1&article=news_missing_2',400,0],['mixed','?article=news_missing_1&story=2-1',400,0],['missing','?article=news_missing_1',404,1]];
 for(const [name,query,status,reads] of invalidIdentity){const before=await fixture.reads();await checked(query,status);assert.equal((await fixture.reads())-before,reads);identityRequests.push({name,status,reads,pass:true})}
 const baseline=await fetch(base+'/tpw-ci-signed/tr');assert.match(baseline.headers.get('content-security-policy')||'',/form-action 'none'/);assert.doesNotMatch(await baseline.text(),/data-interactive/);
 for(const [layout,width,height] of [['desktop',1920,1080],['mobile',390,844]])for(const lang of ['tr','en']){
  const page=await browser.newPage({viewport:{width,height},isMobile:layout==='mobile',hasTouch:layout==='mobile'}),external=[],errors=[];
  page.on('pageerror',e=>errors.push(e.message));page.on('dialog',d=>{errors.push('dialog');void d.dismiss()});
  await page.route('**/*',r=>{const u=new URL(r.request().url());if(u.origin!==base||!['/tpw-ci-interactive/tr','/tpw-ci-interactive/en','/tpw-ci-interactive/css'].includes(u.pathname)){external.push(u.href);return r.abort()}return r.continue()});
  try{
   const url=base+'/tpw-ci-interactive/'+lang;
   const go=await page.goto(url);assert.equal(go.status(),200);assert.equal(await page.locator('html').getAttribute('lang'),lang);
   const left=await page.locator('#pick-left').inputValue(),right=await page.locator('#pick-right').inputValue();assert.match(left,/^[a-f0-9]{64}$/);assert.match(right,/^[a-f0-9]{64}$/);assert.notEqual(left,right);
   assert.equal(await page.locator('#news article').count(),2);assert.equal(await page.locator('#phones article').count(),2);assert.equal(await page.locator('#compare tbody tr').count(),7);assert.equal(await page.locator('#compare td[data-unknown=true]').count(),12);
   
   // TUR84: verify the shared presentation consumes the signed DTO, not the TUR83 hard-coded fixtures.
   const cardChecks={};
   cardChecks.root=await page.locator('[data-presentation=tur84][data-generation="2"]').count()===1;
   cardChecks.news=await page.locator('#news article[data-tur84-card=news]').count()===2;
   cardChecks.localeTitles=(await page.locator('#news h3').allTextContents()).every(t=>t.includes(lang==='tr'?'Kurgusal CURRENT':'Fictional CURRENT'));
   cardChecks.phoneIdentity=await page.locator('#phones [data-tur84-card=identity]').count()===2;
   cardChecks.variants=await page.locator('#phones article[data-variant]').evaluateAll((els)=>{const ids=els.map(e=>e.getAttribute('data-variant'));return ids.length===2&&new Set(ids).size===2&&ids.every(x=>/^[a-f0-9]{64}$/.test(x||''))});
   cardChecks.sevenFields=await page.locator('#phones article').evaluateAll(els=>els.every(e=>Array.from(e.querySelectorAll('[data-tur84-spec]')).map(r=>r.getAttribute('data-tur84-spec')).join(',')==='screen,chip,ram,storage,battery,weight,network'));
   cardChecks.unknowns=await page.locator('#phones [data-tur84-unknown=true]').count()===12;
   cardChecks.tableParity=await page.evaluate(()=>{const ids=[document.querySelector('#pick-left').value,document.querySelector('#pick-right').value];const rows=Array.from(document.querySelectorAll('#compare tbody tr'));const fields=['screen','chip','ram','storage','battery','weight','network'];return rows.length===7&&rows.every((row,i)=>ids.every((id,j)=>{const card=Array.from(document.querySelectorAll('#phones article')).find(e=>e.getAttribute('data-variant')===id);const val=Array.from(card.querySelectorAll('[data-tur84-spec]')).find(e=>e.getAttribute('data-tur84-spec')===fields[i]).querySelector('strong');const td=row.querySelectorAll('td')[j];return val.textContent===td.textContent&&val.getAttribute('data-tur84-unknown')===td.getAttribute('data-unknown')}))});
   cardChecks.noFixture=!(await page.locator('body').innerText()).includes('Fixture A');
   await page.locator('#news article details summary').first().click();
   cardChecks.details=await page.locator('#news article details[open]').count()===1;
   await page.locator('#news article details summary').first().click();
   assert.ok(Object.values(cardChecks).every(Boolean),'TUR84_SHARED_SIGNED_PRESENTATION '+JSON.stringify(cardChecks));
   tur84.push({lang,width,height,checks:cardChecks});
   assert.equal(await page.locator('[data-category-filtering=false]').count(),1);assert.equal(await page.locator('[data-dp-state=DISABLED]').count(),1);assert.equal(await page.locator('script,img,iframe,object,embed,[style]').count(),0);
   const submit=async()=>{const count=(await fixture.reads());const [res]=await Promise.all([page.waitForNavigation({waitUntil:'load'}),page.locator('form button').click()]);assert.equal(res.status(),200);assert.equal((await fixture.reads())-count,1)};
   await page.locator('#q-news').fill('CURRENT');await page.locator('#q-phone').fill('TR');await page.locator('#pick-left').selectOption(right);await page.locator('#pick-right').selectOption(left);await page.locator('input[name=diff]').check();await submit();
   assert.equal(await page.locator('#news article').count(),2);assert.equal(await page.locator('#phones article').count(),1);assert.equal(await page.locator('#compare tbody tr').count(),1);assert.equal(await page.locator('#compare tr[data-known-difference=true]').count(),1);assert.equal(await page.locator('#pick-left').inputValue(),right);assert.equal(await page.locator('#pick-right').inputValue(),left);
   await page.locator('#q-news').fill('no-such-news');await page.locator('#q-phone').fill('no-such-phone');await submit();assert.equal(await page.locator('#news article').count(),0);assert.equal(await page.locator('#phones article').count(),0);
   await page.locator('#q-news').fill('<img src=x onerror=alert(1)>');await submit();assert.equal(await page.locator('#q-news').inputValue(),'<img src=x onerror=alert(1)>');assert.equal(await page.locator('img,script').count(),0);
   await page.locator('#q-news').fill('CURRENT');await page.locator('#q-phone').fill('TR');await submit();
   const langLink=page.locator('a[hreflang="'+(lang==='tr'?'en':'tr')+'"]');const link=await langLink.getAttribute('href');assert.equal(new URL(link,base).searchParams.get('left'),right);assert.equal(new URL(link,base).searchParams.get('phone'),'TR');
   const bg=new Set();
   for(const theme of ['dark','light']){
    if(theme==='light')await page.locator('#theme').check();
    bg.add(await page.locator('.tpw37').evaluate(el=>getComputedStyle(el).backgroundColor));
    const sizes=await page.evaluate(()=>({viewport:document.documentElement.clientWidth,scroll:document.documentElement.scrollWidth}));assert.ok(sizes.scroll<=sizes.viewport+1);assert.deepEqual(external,[]);assert.deepEqual(errors,[]);
    await page.evaluate(()=>scrollTo(0,0));const file=layout+'-'+lang+'-'+theme+'.png';await page.screenshot({path:join(dir,file),fullPage:true,animations:'disabled'});const bytes=readFileSync(join(dir,file));evidence.push({file,bytes:bytes.length,sha256:createHash('sha256').update(bytes).digest('hex'),lang,theme,width,height,layout:sizes,externalRequests:0,pageErrors:0});
   }assert.equal(bg.size,2);
   // TUR85: fresh signed detail request, exact variant and all seven values.
   await page.goto(url);const card=page.locator('#phones article').first();
   const id=await card.getAttribute('data-variant'),label=await card.locator('h3').innerText();
   const snapshot=await card.locator('[data-tur84-spec]').evaluateAll(els=>els.map(e=>({field:e.getAttribute('data-tur84-spec'),value:e.querySelector('strong').textContent,unknown:e.querySelector('strong').getAttribute('data-tur84-unknown')})));
   const detailLink=card.locator('[data-device-details]'),detailUrl=await detailLink.getAttribute('href');
   const checks85={link:new URL(detailUrl,base).searchParams.get('device')===id};
   const navRead=async locator=>{const before=await fixture.reads();const [response]=await Promise.all([page.waitForNavigation({waitUntil:'load'}),locator.click()]);return {status:response?.status(),reads:(await fixture.reads())-before}};
   let n=await navRead(detailLink);checks85.fresh=n.status===200&&n.reads===1;
   const pane=page.locator('[data-tur85-detail]');checks85.identity=await pane.getAttribute('data-tur85-detail')===id&&await page.locator('#detail-variant').innerText()===id;
   checks85.label=await page.locator('#detail-title').innerText()===label;
   const actual=await pane.locator('[data-tur84-spec]').evaluateAll(els=>els.map(e=>({field:e.getAttribute('data-tur84-spec'),value:e.querySelector('strong').textContent,unknown:e.querySelector('strong').getAttribute('data-tur84-unknown')})));
   checks85.specs=actual.length===7&&JSON.stringify(actual)===JSON.stringify(snapshot);
   const known=actual.filter(x=>x.unknown==='false').length;
   checks85.coverage=Number(await page.locator('#detail-coverage').getAttribute('value'))===known&&await pane.locator('[data-known-count]').getAttribute('data-known-count')===String(known);
   checks85.gates=await page.locator('[data-dp-state=DISABLED]').count()===1&&await page.locator('script,img,iframe,object,embed,[style]').count()===0&&(await page.locator('body').innerText()).includes('HARD NO-GO');
   const size85=await page.evaluate(()=>({viewport:document.documentElement.clientWidth,scroll:document.documentElement.scrollWidth}));
   checks85.layout=size85.scroll<=size85.viewport+1;
   await page.evaluate(()=>scrollTo(0,0));const file85='detail-'+layout+'-'+lang+'.png';await page.screenshot({path:join(dir,file85),fullPage:true,animations:'disabled'});const bytes85=readFileSync(join(dir,file85));detailEvidence.push({file:file85,bytes:bytes85.length,sha256:createHash('sha256').update(bytes85).digest('hex'),lang,width,height,variant:id,layout:size85});
   const switchLink=page.locator('a[hreflang="'+(lang==='tr'?'en':'tr')+'"]');n=await navRead(switchLink);
   checks85.language=n.status===200&&n.reads===1&&await page.locator('html').getAttribute('lang')===(lang==='tr'?'en':'tr')&&await page.locator('[data-tur85-detail]').getAttribute('data-tur85-detail')===id;
   n=await navRead(page.locator('#detail-back'));checks85.back=n.status===200&&n.reads===1&&await page.locator('#phones article').count()===2&&await page.locator('[data-tur85-detail]').count()===0;
   n=await navRead(page.locator('[data-device-details="'+id+'"]'));assert.equal(n.status,200);
   n=await navRead(page.locator('#detail-add'));checks85.compare=n.status===200&&n.reads===1&&await page.locator('#pick-right').inputValue()===id&&await page.locator('#pick-left').inputValue()!==id&&await page.locator('#compare tbody tr').count()===7;
   checks85.clean=external.length===0&&errors.length===0;
   assert.equal(Object.keys(checks85).length,12);assert.ok(Object.values(checks85).every(Boolean),'TUR85_DETAIL '+JSON.stringify(checks85));tur85.push({lang,width,height,variant:id,checks:checks85});
   // TUR86: compare a distinct ordered pair, verify summary against actual signed fields,
   // and reopen a canonical same-origin link with a fresh read.
   await page.goto(url);await page.locator('#q-news').fill('CURRENT');await page.locator('#q-phone').fill('TR');
   await page.locator('#pick-left').selectOption(right);await page.locator('#pick-right').selectOption(left);
   await submit();
   const checks86={};
   const panel86=page.locator('#compare');
   const selection=await panel86.locator('[data-compare-variant]').evaluateAll(els=>els.map(e=>({id:e.getAttribute('data-compare-variant'),coverage:Number(e.querySelector('meter').getAttribute('value'))})));
   checks86.orderedVariants=selection.length===2&&selection[0].id===right&&selection[1].id===left;
   checks86.coverage=selection.every(p=>p.coverage===1);
   const allRows=await panel86.locator('tbody tr').evaluateAll(els=>els.map(e=>({field:e.getAttribute('data-field'),group:e.getAttribute('data-field-group'),state:e.getAttribute('data-compare-state'),diff:e.getAttribute('data-known-difference'),cells:Array.from(e.querySelectorAll('td')).map(td=>({unknown:td.getAttribute('data-unknown'),text:td.textContent}))})));
   checks86.fields=allRows.map(x=>x.field).join(',')==='screen,chip,ram,storage,battery,weight,network';
   checks86.groups=allRows.map(x=>x.group).join(',')==='display,compute,compute,compute,power,body,connectivity';
   checks86.classification=allRows.length===7&&allRows.every(x=>{const [a,b]=x.cells;const want=a.unknown==='true'||b.unknown==='true'?'unknown':a.text===b.text?'same':'different';return x.state===want&&x.diff===String(want==='different')});
   const summary86=async()=>Object.fromEntries(await panel86.locator('[data-compare-summary]').evaluateAll(els=>els.map(e=>[e.getAttribute('data-compare-summary'),Number(e.getAttribute('data-count'))])));
   const summary=await summary86();checks86.summary=summary.same===0&&summary.different===1&&summary.unknown===6;
   const href=await page.locator('#compare-share').getAttribute('href'),canonical=new URL(href,base);
   checks86.canonical=canonical.origin===base&&canonical.pathname==='/tpw-ci-interactive/'+lang&&canonical.hash==='#compare'&&canonical.searchParams.toString()===new URLSearchParams({left:right,right:left,diff:'0'}).toString();
   n=await navRead(page.locator('#compare-share'));checks86.freshReplay=n.status===200&&n.reads===1&&await page.locator('#pick-left').inputValue()===right&&await page.locator('#pick-right').inputValue()===left&&await page.locator('#q-news').inputValue()===''&&await page.locator('#q-phone').inputValue()===''&&await panel86.locator('tbody tr').count()===7;
   const size86=await page.evaluate(()=>({viewport:document.documentElement.clientWidth,scroll:document.documentElement.scrollWidth}));
   checks86.layout=size86.scroll<=size86.viewport+1;
   const file86='compare-'+layout+'-'+lang+'.png';await panel86.screenshot({path:join(dir,file86),animations:'disabled'});const bytes86=readFileSync(join(dir,file86));compareEvidence.push({file:file86,bytes:bytes86.length,sha256:createHash('sha256').update(bytes86).digest('hex'),lang,width,height,scope:'COMPARE_SECTION',layout:size86});
   await page.locator('input[name=diff]').check();await submit();
   checks86.filter=await panel86.locator('tbody tr').count()===1&&await panel86.locator('tbody tr[data-compare-state=different]').count()===1&&JSON.stringify(await summary86())===JSON.stringify(summary);
   const filteredHref=await page.locator('#compare-share').getAttribute('href');
   n=await navRead(page.locator('#compare-share'));checks86.filteredShare=new URL(filteredHref,base).searchParams.toString()===new URLSearchParams({left:right,right:left,diff:'1'}).toString()&&n.status===200&&n.reads===1&&await page.locator('input[name=diff]').isChecked()&&await panel86.locator('tbody tr').count()===1;
   checks86.clean=external.length===0&&errors.length===0&&await page.locator('script,img,iframe,object,embed,[style]').count()===0;
   assert.equal(Object.keys(checks86).length,12);assert.ok(Object.values(checks86).every(Boolean),'TUR86_COMPARISON '+JSON.stringify(checks86));tur86.push({lang,width,height,checks:checks86});
   // TUR87: select original list position, never manufacture a persistent article identity.
   await page.goto(url);const original=await page.locator('#news article [data-story-link]').evaluateAll(els=>els.map(e=>e.getAttribute('data-story-link')));
   await page.locator('#q-news').fill('CURRENT');await submit();
   const filtered=await page.locator('#news article [data-story-link]').evaluateAll(els=>els.map(e=>e.getAttribute('data-story-link')));
   const newsCard=page.locator('#news article').last(),newsLink=newsCard.locator('[data-story-link]');
   const position=await newsLink.getAttribute('data-story-link'),newsHref=await newsLink.getAttribute('href');
   const title87=await newsCard.locator('h3').innerText(),summary87=await newsCard.locator(':scope > p').last().innerText(),body87=await newsCard.locator('details p').textContent();
   const checks87={originalPosition:original.join(',')==='2-1,2-2'&&filtered.join(',')===original.join(',')&&position==='2-2'&&new URL(newsHref,base).searchParams.get('story')===position};
   n=await navRead(newsLink);checks87.fresh=n.status===200&&n.reads===1;
   checks87.title=await page.locator('#story-title').innerText()===title87;
   checks87.summary=await page.locator('#story-summary').innerText()===summary87;
   checks87.body=await page.locator('#story-body').textContent()===body87;
   checks87.provenance=await page.locator('[data-content-origin=LOCAL_SYNTHETIC_SIGNED]').count()===1&&await page.locator('#story-position').innerText()===position&&await page.locator('[data-metadata-absent=true]').count()===1&&await page.locator('[data-story-position]').count()===1;
   checks87.gates=await page.locator('[data-dp-state=DISABLED]').count()===1&&(await page.locator('body').innerText()).includes('HARD NO-GO')&&await page.locator('script,img,iframe,object,embed,[style]').count()===0;
   const size87=await page.evaluate(()=>({viewport:document.documentElement.clientWidth,scroll:document.documentElement.scrollWidth}));checks87.layout=size87.scroll<=size87.viewport+1;
   await page.evaluate(()=>scrollTo(0,0));const file87='news-detail-'+layout+'-'+lang+'.png';await page.screenshot({path:join(dir,file87),fullPage:true,animations:'disabled'});const bytes87=readFileSync(join(dir,file87));newsEvidence.push({file:file87,bytes:bytes87.length,sha256:createHash('sha256').update(bytes87).digest('hex'),lang,width,height,position,layout:size87});
   const otherLang=lang==='tr'?'en':'tr';n=await navRead(page.locator('a[hreflang="'+otherLang+'"]'));checks87.locale=n.status===200&&n.reads===1&&await page.locator('html').getAttribute('lang')===otherLang&&await page.locator('[data-story-position]').getAttribute('data-story-position')===position&&(await page.locator('#story-title').innerText()).includes(otherLang==='tr'?'Kurgusal CURRENT':'Fictional CURRENT');
   n=await navRead(page.locator('#story-back'));checks87.back=n.status===200&&n.reads===1&&await page.locator('#q-news').inputValue()==='CURRENT'&&await page.locator('#news article').count()===2&&await page.locator('[data-story-position]').count()===0;
   n=await navRead(page.locator('[data-story-link="'+position+'"]'));assert.equal(n.status,200);
   const share87=new URL(await page.locator('#story-share').getAttribute('href'),base);
   checks87.canonical=share87.origin===base&&share87.pathname==='/tpw-ci-interactive/'+otherLang&&share87.searchParams.toString()===new URLSearchParams({story:position}).toString()&&share87.hash==='';
   const translatedTitle=await page.locator('#story-title').innerText();n=await navRead(page.locator('#story-share'));
   checks87.replay=n.status===200&&n.reads===1&&await page.locator('#story-title').innerText()===translatedTitle&&await page.locator('[data-story-position]').getAttribute('data-story-position')===position;
   n=await navRead(page.locator('#story-back'));checks87.searchReset=n.status===200&&n.reads===1&&await page.locator('#q-news').inputValue()==='';
   checks87.clean=external.length===0&&errors.length===0&&await page.locator('script,img,iframe,object,embed,[style]').count()===0;
   assert.equal(Object.keys(checks87).length,14);assert.ok(Object.values(checks87).every(Boolean),'TUR87_NEWS '+JSON.stringify(checks87));tur87.push({lang,width,height,position,checks:checks87});
   // TUR88: compare identity and byte digest against independently signed fixture bytes.
   await page.goto(url);
   const expected88=fixture.expectedNewsIdentity[1];
   n=await navRead(page.locator('[data-story-link="2-2"]'));assert.equal(n.status,200);
   const checks88={};
   checks88.version=await page.locator('[data-dto-version="1.1"]').count()===1;
   checks88.identity=await page.locator('#article-id').innerText()===expected88.articleId;
   checks88.digest=await page.locator('#article-document-digest').innerText()===expected88.documentSha256;
   const legacyTitle=await page.locator('#story-title').innerText(),legacyBody=await page.locator('#story-body').textContent();
   const href88=new URL(await page.locator('#article-share').getAttribute('href'),base);
   checks88.link=href88.origin===base&&href88.pathname==='/tpw-ci-interactive/'+lang&&href88.searchParams.toString()===new URLSearchParams({article:expected88.articleId}).toString()&&!href88.hash;
   n=await navRead(page.locator('#article-share'));checks88.fresh=n.status===200&&n.reads===1;
   checks88.articleView=await page.locator('[data-article-view]').getAttribute('data-article-view')===expected88.articleId&&await page.locator('[data-story-position]').count()===0&&await page.locator('#story-title').innerText()===legacyTitle&&await page.locator('#story-body').textContent()===legacyBody;
   const size88=await page.evaluate(()=>({viewport:document.documentElement.clientWidth,scroll:document.documentElement.scrollWidth}));
   checks88.layout=size88.scroll<=size88.viewport+1;
   const file88='article-identity-'+layout+'-'+lang+'.png';await page.evaluate(()=>scrollTo(0,0));await page.screenshot({path:join(dir,file88),fullPage:true,animations:'disabled'});const bytes88=readFileSync(join(dir,file88));identityEvidence.push({file:file88,bytes:bytes88.length,sha256:createHash('sha256').update(bytes88).digest('hex'),lang,width,height,articleId:expected88.articleId,documentSha256:expected88.documentSha256,layout:size88});
   n=await navRead(page.locator('a[hreflang="'+otherLang+'"]'));checks88.locale=n.status===200&&n.reads===1&&await page.locator('html').getAttribute('lang')===otherLang&&await page.locator('#article-id').innerText()===expected88.articleId&&await page.locator('#article-document-digest').innerText()===expected88.documentSha256;
   checks88.provenance=await page.locator('[data-tur88-identity=SIGNED_SOURCE]').count()===1&&await page.locator('[data-metadata-absent=true]').count()===1&&await page.locator('[data-dp-state=DISABLED]').count()===1;
   n=await navRead(page.locator('#story-back'));checks88.back=n.status===200&&n.reads===1&&await page.locator('#news article').count()===2&&await page.locator('[data-article-view]').count()===0;
   checks88.clean=external.length===0&&errors.length===0&&await page.locator('script,img,iframe,object,embed,[style]').count()===0;
   assert.equal(Object.keys(checks88).length,11);assert.ok(Object.values(checks88).every(Boolean),'TUR88_ARTICLE '+JSON.stringify(checks88));tur88.push({lang,width,height,articleId:expected88.articleId,documentSha256:expected88.documentSha256,checks:checks88});




  }finally{await page.close()}
 }
 // Chromium enforcement on the separate form-enabled document.
 const probe=await browser.newPage();try{
  await probe.goto(path);const violations=await probe.evaluate(async()=>{
   const v=[];document.addEventListener('securitypolicyviolation',e=>v.push(e.effectiveDirective));
   const script=document.createElement('script');script.textContent='window.tpwInteractiveExecuted=true';document.body.append(script);
   let blocked=false;try{await fetch('http://127.0.0.1:3135/read')}catch{blocked=true}
   const form=document.createElement('form');form.action='https://example.invalid/blocked';document.body.append(form);form.submit();
   await new Promise(r=>setTimeout(r,250));return {v,blocked,executed:Reflect.get(window,'tpwInteractiveExecuted')===true}
  });assert.equal(violations.executed,false);assert.equal(violations.blocked,true);assert.ok(violations.v.some(x=>x.startsWith('script-src')));assert.ok(violations.v.includes('connect-src'));assert.ok(violations.v.includes('form-action'));
 }finally{await probe.close()}
 await fixture.renderFault(true);await checked('?news=CURRENT',503);await fixture.renderFault(false);await checked('?news=CURRENT');
 await fixture.envelopeFault(true);await checked('?news=CURRENT',503);await fixture.envelopeFault(false);await checked('?news=CURRENT');
 await fixture.expire(true);await checked('?phone=TR',503);await fixture.expire(false);await checked('?phone=TR');
 const lastId=tur85.at(-1).variant;await fixture.expire(true);try{await checked('?device='+lastId,503);detailRequests.push({name:'expired',status:503,pass:true})}finally{await fixture.expire(false)}await checked('?device='+lastId);
 assert.equal(tur85.length,4);assert.equal(detailEvidence.length,4);assert.equal(detailRequests.length,5);const pass85=tur85.reduce((n,x)=>n+Object.values(x.checks).filter(Boolean).length,0)+detailRequests.filter(x=>x.pass).length;assert.equal(pass85,53);console.log('PASS TUR85 '+runtime+' verified device detail 53/53; 4 new PNG');
 await fixture.expire(true);try{await checked('?story=2-2',503);newsRequests.push({name:'expired',status:503,pass:true})}finally{await fixture.expire(false)}await checked('?story=2-2');
 const articleQuery='?article='+encodeURIComponent(fixture.expectedNewsIdentity[1].articleId);await fixture.expire(true);try{await checked(articleQuery,503);identityRequests.push({name:'expired',status:503,pass:true})}finally{await fixture.expire(false)}await checked(articleQuery);
 assert.equal(tur88.length,4);assert.equal(identityEvidence.length,4);assert.equal(identityRequests.length,5);const pass88=tur88.reduce((n,x)=>n+Object.values(x.checks).filter(Boolean).length,0)+identityRequests.filter(x=>x.pass).length;assert.equal(pass88,49);console.log("PASS TUR88 "+runtime+" signed source identity 49/49; 4 new PNG");
 assert.equal(tur87.length,4);assert.equal(newsEvidence.length,4);assert.equal(newsRequests.length,8);const pass87=tur87.reduce((n,x)=>n+Object.values(x.checks).filter(Boolean).length,0)+newsRequests.filter(x=>x.pass).length;assert.equal(pass87,64);console.log("PASS TUR87 "+runtime+" generation-scoped news detail 64/64; 4 new PNG");
 assert.equal(tur86.length,4);assert.equal(compareEvidence.length,4);const pass86=tur86.reduce((n,x)=>n+Object.values(x.checks).filter(Boolean).length,0);assert.equal(pass86,48);console.log("PASS TUR86 "+runtime+" comparison center 48/48; 4 new section PNG");
 assert.equal(evidence.length,8);assert.equal(tur84.length,4);const tur84Pass=tur84.reduce((n,x)=>n+Object.values(x.checks).filter(Boolean).length,0);assert.equal(tur84Pass,40);console.log('PASS TUR84 '+runtime+' shared signed presentation 40/40; existing 8 PNG');writeFileSync(join(dir,'evidence.json'),JSON.stringify({head:sha,runtime,tur84:{pass:tur84Pass,total:40,source:'REQUEST_TIME_VERIFIED_SYNTHETIC_D1',cases:tur84},tur85:{pass:pass85,total:53,cases:tur85,requests:detailRequests,images:detailEvidence},tur86:{pass:pass86,total:48,cases:tur86,images:compareEvidence},tur87:{pass:pass87,total:64,cases:tur87,requests:newsRequests,images:newsEvidence,identity:"GENERATION_SCOPED_POSITION_NOT_ARTICLE_ID"},tur88:{pass:pass88,total:49,cases:tur88,requests:identityRequests,images:identityEvidence,schemaVersion:"1.1",identity:"ORIGINAL_SIGNED_DOCUMENT_ID",revision:"VERIFIED_DOCUMENT_BYTES_SHA256_NOT_REVISION_CHAIN"},chromium:browser.version(),renderer:'REACT_STATIC_SSR',interaction:'SERVER_GET_ONLY',cspEnforcement:'BROWSER_SCRIPT_CONNECT_EXTERNAL_FORM_DENIED',hydration:'NOT_RUN',receiverLastByte:'NOT_VERIFIED',evidence},null,2)+'\n');
 console.log('PASS TUR48 '+runtime+' interactive signed GET, bounded query, search, variant pair, known difference, XSS, native form CSP, fault recovery, 8 PNG');
}
