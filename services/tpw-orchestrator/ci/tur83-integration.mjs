import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {spawnSync} from 'node:child_process';
import {mkdirSync,readFileSync,writeFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {join} from 'node:path';
import {setTimeout as sleep} from 'node:timers/promises';
const require=createRequire(new URL('../../../apps/web/package.json',import.meta.url));
const {chromium}=require('@playwright/test');
const [runtime,out]=process.argv.slice(2);
assert.ok(['next','workerd'].includes(runtime)&&out);
const head=spawnSync('git',['rev-parse','HEAD'],{encoding:'utf8'}).stdout.trim();
assert.equal(head,process.env.TOPWHIZ_EXPECTED_HEAD);assert.match(head,/^[a-f0-9]{40}$/);
const hash=b=>createHash('sha256').update(b).digest('hex');
assert.equal(hash(readFileSync(new URL('./tur83-source/index.html',import.meta.url))),'cd20c0dd5d3d21d331f1a03c080b619cafec06c5c6641f4338d7880ee9ec7ea4');
const historical=JSON.parse(readFileSync(new URL('./tur83-source/qa.json',import.meta.url),'utf8'));
assert.equal(historical.pass,30);assert.equal(historical.total,30);assert.equal(historical.scope,'LOCAL_STANDALONE_SYNTHETIC_PREVIEW_NOT_INTEGRATED');
const base='http://127.0.0.1:'+(runtime==='next'?3134:3116),url=base+'/tpw-ci-tur83/tr';
mkdirSync(out,{recursive:true});
let res;for(let i=0;i<100;i++){try{res=await fetch(url,{signal:AbortSignal.timeout(2000)});if(res.status===200)break}catch{}await sleep(500)}
assert.equal(res?.status,200,'TUR83 preview not ready');
const browser=await chromium.launch(),results=[],screenshots={};
try{
 for(const [width,height] of [[1440,1000],[390,844]]){
  const ctx=await browser.newContext({viewport:{width,height},deviceScaleFactor:1,serviceWorkers:'block',reducedMotion:'reduce'});
  const page=await ctx.newPage(),errors=[],external=[],exceptions=[],checks={};
  page.on('pageerror',e=>errors.push(e.message));
  await page.route('**/*',r=>{const u=new URL(r.request().url());if(u.origin!==base||!['GET','HEAD'].includes(r.request().method())){external.push({url:u.href,method:r.request().method()});return r.abort()}return r.continue()});
  const check=(k,v)=>{checks[k]=Boolean(v)};
  const shot=async lang=>{await page.evaluate(()=>scrollTo(0,0));const file=runtime+'-'+lang+'-'+width+'.png';await page.screenshot({path:join(out,file),fullPage:true,animations:'disabled'});const bytes=readFileSync(join(out,file));assert.ok(bytes.length>1000);screenshots[file]={bytes:bytes.length,sha256:hash(bytes)}};
  const l=s=>page.locator(s);
  try{
   const response=await page.goto(url,{waitUntil:'networkidle',timeout:20000});
   check('http_200',response?.status()===200);
   check('robots_noindex',/noindex/i.test(await l('meta[name=robots]').first().getAttribute('content')??''));
   if(runtime==='workerd'){const headers=response.headers();check('workerd_no_store',['cache-control','cdn-cache-control','cloudflare-cdn-cache-control'].every(k=>/no-store/.test(headers[k]??'')))}
   await l('[data-ready=true]').waitFor();
   check('tr_initial',await l('html').getAttribute('lang')==='tr'&&await l('#newsGrid article').count()===3);
   check('atlas_three',await l('#phoneGrid article').count()===3);
   check('tr_no_overflow',await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
   check('tr_no_go',(await l('body').innerText()).includes('HARD NO-GO'));await shot('tr');
   await l('#newsSearch').fill('batarya');check('news_filter',await l('#newsGrid article').count()===1);
   await l('#newsGrid summary').click();check('article_expands',await l('#newsGrid details').getAttribute('open')!==null);
   await l('#newsSearch').fill('zzzz');check('empty_news',await l('#newsEmpty').isVisible());await l('#newsSearch').fill('');
   await l('#phoneSearch').fill('F-03');check('atlas_filter',await l('#phoneGrid article').count()===1);
   await l('#phoneGrid button').click();check('compare_selection',await l('#b').inputValue()==='C'&&(await l('#rows').innerText()).includes('Bilinmiyor'));
   await l('#diff').check();check('unknown_not_difference',await l('#rows tr').count()===0&&await l('#compareEmpty').isVisible());
   await l('#diff').uncheck();await l('#phoneSearch').fill('');await l('#b').selectOption('B');
   await l('[data-lang=en]').click();await page.waitForFunction(()=>document.documentElement.lang==='en');check('en_switch',await l('html').getAttribute('lang')==='en'&&await l('#newsGrid h3').first().innerText()==='Fictional display lab');
   check('en_no_overflow',await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
   check('dp_disabled',(await l('#dp').innerText()).includes('DISABLED'));
   check('en_no_go',(await l('body').innerText()).includes('HARD NO-GO'));await shot('en');
   await l('#a').focus();await page.keyboard.press('Tab');check('keyboard_focus',await page.evaluate(()=>document.activeElement.id==='b'));
   check('no_js_error',errors.length===0);check('no_remote_request',external.length===0);
  }catch(e){exceptions.push(String(e));checks.completed_all_checks=false}finally{results.push({viewport:[width,height],checks,pageErrors:errors,blockedRequests:external,exceptions});await ctx.close()}
 }
 const pass=results.reduce((n,r)=>n+Object.values(r.checks).filter(Boolean).length,0),total=results.reduce((n,r)=>n+Object.keys(r.checks).length,0),expected=runtime==='next'?38:40;
 const status=pass===total&&total===expected&&Object.keys(screenshots).length===4&&results.every(r=>r.exceptions.length===0)?'PASS':'FAIL_OR_INCOMPLETE';
 writeFileSync(join(out,'integration-qa.json'),JSON.stringify({scope:'LOCAL_DUAL_RUNTIME_SYNTHETIC',head,runtime,browser:browser.version(),production:'HARD_NO_GO',physicalSafari:'NOT_RUN',signedD1Integration:'NOT_CONNECTED',historicalStandalone:30,pass,total,expected,status,results,screenshots},null,2)+'\n');
 console.log('TUR83 '+runtime+' '+status+' '+pass+'/'+total+' expected='+expected+' png='+Object.keys(screenshots).length);
 assert.equal(status,'PASS');
}finally{await browser.close()}
