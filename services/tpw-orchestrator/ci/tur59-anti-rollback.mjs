/** TUR59 independent rollback-domain experiment, disposable CI only. */
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {generateKeyPairSync,sign,createHash} from 'node:crypto';
import {mkdtempSync,readFileSync,writeFileSync,rmSync,mkdirSync} from 'node:fs';
import {join} from 'node:path';
import {canonicalHash,canonicalBytes} from '../src/canonical.mjs';
import {b64url} from '../src/revision-proofs.mjs';
import {generationMessage} from '../src/news-projection.mjs';
import {checkpointMessage,contentState} from './tur59-checkpoint-read.mjs';
import {interactiveRoute} from './tur48-interactive-route.mjs';
import {testRevisionAuthority} from './tur63-revision-acceptance.mjs';
import {openRootAuthority,testRootAuthority} from './tur65-root-pg.mjs';
import {openWitnesses,testWitnesses} from './tur67-witness-acceptance.mjs';
import {openMembership,testMembership} from './tur69-membership-acceptance.mjs';
import {openProgress,testProgress} from './tur71-progress-acceptance.mjs';
const tables=['tpw_stage','tpw_hourly_run','tpw_device_variants','tpw_device_revisions','tpw_revision_heads','tpw_revision_approvals','tpw_source_rights','tpw_revision_revocations','tpw_revision_operations','tpw_revision_authority','tpw_revision_authority_events','tpw_news_projection_ops','tpw_news_projection_rows','tpw_news_projection_head','tpw_device_evidence'];
async function snapshot(db){
 const names=await db.prepare("SELECT name FROM sqlite_schema WHERE type='table' AND name LIKE 'tpw_%' ORDER BY name").all();
 assert.deepEqual(names.results.map(x=>x.name),[...tables].sort());
 const rows={};for(const t of tables){const r=await db.prepare('SELECT * FROM '+t+' ORDER BY rowid').all();assert.equal(r.success,true);rows[t]=r.results}
 return {rows,hash:await canonicalHash(rows)};
}
async function restore(db,s){
 const stmts=[...tables].reverse().map(t=>db.prepare('DELETE FROM '+t));
 for(const t of tables)for(const row of s.rows[t]){const k=Object.keys(row);assert.ok(k.every(x=>/^[a-z_][a-z0-9_]*$/.test(x)));stmts.push(db.prepare('INSERT INTO '+t+'('+k.join(',')+') VALUES('+k.map(()=>'?').join(',')+')').bind(...k.map(x=>row[x])))}
 const r=await db.batch(stmts);assert.ok(r.every(x=>x.success));assert.equal((await snapshot(db)).hash,s.hash,'FULL_LOGICAL_SNAPSHOT_HASH');
}
const keyPin=k=>k.publicKey.export({type:'spki',format:'der'}).subarray(-32).toString('base64url');
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
export async function runAntiRollback({root,source,token,require,dir,sha,signedFixture,revisionOnly=false,rootOnly=false,witnessOnly=false,membershipOnly=false,progressOnly=false}){
 const tmp=mkdtempSync(join(root,'apps/web/ci/.tpw-anti-rollback-'));
 let auth,content,seed,browser,rootAuthority,phase='RESOLVE',mode='normal',last,barrier;
 const counts={authorityCalls:0,globalDenied:0,hostDtoCalls:0,hostHtmlCalls:0},cases=[],proofs=new Map(),visuals=[];
 try{
  const wrRequire=createRequire(require.resolve('wrangler'));
  const {Miniflare,convertV4MiniflareOptions,Response:LocalResponse}=wrRequire('miniflare');
  const esbuild=wrRequire('esbuild'),edge=require.resolve('react-dom/server.edge');
  const cfg=JSON.parse(readFileSync(join(root,'apps/web/dist/server/wrangler.json'),'utf8'));
  const Resp=LocalResponse??Response;
  const baseWorker={compatibilityDate:cfg.compatibility_date,compatibilityFlags:cfg.compatibility_flags??[],outboundService:async()=>{counts.globalDenied++;return new Resp(null,{status:403})}};
  const keys=await Promise.all([0,1,2].map(()=>crypto.subtle.generateKey('Ed25519',true,['sign','verify'])));
  const pins=await Promise.all(keys.map(k=>crypto.subtle.exportKey('raw',k.publicKey).then(b64url)));
  const newsKeys={ci:generateKeyPairSync('ed25519'),authority:generateKeyPairSync('ed25519'),editor:generateKeyPairSync('ec',{namedCurve:'prime256v1'})};
  const checkpointKeys=generateKeyPairSync('ed25519'),wrongKeys=generateKeyPairSync('ed25519'),transitionKeys=revisionOnly?generateKeyPairSync('ed25519'):null;
  if(transitionKeys)assert.equal(new Set([...pins,keyPin(newsKeys.ci),keyPin(newsKeys.authority),keyPin(checkpointKeys),keyPin(transitionKeys)]).size,7);
  const vars={TPW_MODE:'LOCAL_DRY_RUN',TPW_RELEASE_GATE:'CLOSED',TPW_GITHUB_WRITES:'DISABLED',TPW_EDITOR_PUBLIC_KEY:pins[0],TPW_LICENSE_PUBLIC_KEY:pins[1],TPW_REVOCATION_PUBLIC_KEY:pins[2],TPW_SYNC_CI_PUBLIC_KEY:keyPin(newsKeys.ci),TPW_SYNC_AUTHORITY_PUBLIC_KEY:keyPin(newsKeys.authority),TPW_SYNC_REPO_ID:111,TPW_SYNC_WORKFLOW_ID:222,TPW_EDITOR_PUBLIC_KEY_SPKI_B64:newsKeys.editor.publicKey.export({type:'spki',format:'der'}).toString('base64'),TPW_CHECKPOINT_PUBLIC_KEY:keyPin(checkpointKeys)};
  assert.equal(new Set([...pins,vars.TPW_SYNC_CI_PUBLIC_KEY,vars.TPW_SYNC_AUTHORITY_PUBLIC_KEY,vars.TPW_CHECKPOINT_PUBLIC_KEY]).size,6);
  const ci=join(root,'services/tpw-orchestrator/ci');
  const common={bundle:true,platform:'browser',format:'esm',target:'es2022',jsx:'automatic',conditions:['workerd','worker','browser'],define:{'process.env.NODE_ENV':'"production"'},external:['cloudflare:workers'],metafile:true,logLevel:'silent'};
  phase='AUTHORITY_BUNDLE';
  await esbuild.build({...common,entryPoints:[join(ci,revisionOnly?'tur63-revision-worker.mjs':'tur59-checkpoint-worker.mjs')],outfile:join(tmp,'authority.mjs')});
  phase='AUTHORITY_BOOT';
  auth=new Miniflare(convertV4MiniflareOptions({host:'127.0.0.1',port:3119,cf:false,workers:[{...baseWorker,name:'tpw-checkpoint-ci-only',modulesRoot:tmp,modules:[{type:'ESModule',path:join(tmp,'authority.mjs')}],bindings:{TPW_CHECKPOINT_PRIVATE_PKCS8:checkpointKeys.privateKey.export({type:'pkcs8',format:'der'}).toString('base64'),...(revisionOnly?{TPW_TRANSITION_PUBLIC_KEY:keyPin(transitionKeys)}:{})},d1Databases:{TPW_AUTHORITY_DB:'00000000-0000-0000-0000-000000000168'}}]}));
  assert.equal((await auth.ready).origin,'http://127.0.0.1:3119');
  const authBindings=await auth.getBindings(),adb=authBindings.TPW_AUTHORITY_DB;
  assert.equal(typeof adb.prepare,'function');assert.equal(authBindings.TPW_DB,undefined);
  await adb.prepare('CREATE TABLE checkpoint(singleton INTEGER PRIMARY KEY CHECK(singleton=1), serial INTEGER NOT NULL CHECK(serial>0),generation INTEGER NOT NULL CHECK(generation>0),operation TEXT NOT NULL,epoch INTEGER NOT NULL CHECK(epoch>=0),heads_hash TEXT NOT NULL,generation_signature TEXT NOT NULL)').run();
  const forward=async req=>{
   counts.authorityCalls++;
   const u=new URL(req.url);
   if(req.method!=='GET'||u.origin!=='http://127.0.0.1:3119'||u.pathname!=='/checkpoint'||[...u.searchParams].length!==1||!/^[A-Za-z0-9_-]{43}$/.test(u.searchParams.get('nonce')||''))return new Resp(null,{status:503});
   if(mode==='unavailable')return new Resp(null,{status:503});
   const res=await fetch(u,{redirect:'error',cache:'no-store',signal:AbortSignal.timeout(3000)});
   if(res.status!==200)return new Resp(null,{status:503});
   const raw=await res.text();assert.ok(raw.length<=4096);
   let body=raw;
   if(mode==='replay'){assert.ok(last);body=last}
   else if(mode==='wrong-signer'){const v=JSON.parse(raw);v.signature=sign(null,canonicalBytes(checkpointMessage(v.nonce,v.checkpoint)),wrongKeys.privateKey).toString('base64url');body=JSON.stringify(v)}
   else last=raw;
   if(barrier){const gate=barrier;barrier=undefined;gate.arrived();await gate.release}
   return new Resp(body,{headers:{'Cache-Control':'private, no-store','Content-Type':'application/json; charset=utf-8'}});
  };
  phase='CONTENT_BUNDLE';
  const route=(s,interactive)=>{
   s=s.replace('@/ci/tpw-interactive-view','../tpw-interactive-view').replace('__TPW_CI_SECRET__',token);
   s='import {env as nativeEnv} from "cloudflare:workers";\nimport {readGuardedDto} from "'+join(ci,'tur59-checkpoint-read.mjs')+'";\n'+(interactive?'import {renderInteractiveDocument} from "../tpw-interactive-document";\n':'import {renderSignedDocument} from "../tpw-signed-document";\n')+s;
   const start=s.indexOf('async function read('),end=s.indexOf('\nconst css=',start);assert.ok(start>=0&&end>start);
   const render=interactive?'renderInteractiveDocument(dto,lang,view)':'renderSignedDocument(dto,lang)';
   const schema=interactive?'TPW_SIGNED_INTERACTIVE_V1':'TPW_SIGNED_RENDER_V1';
   const replacement='async function read('+(interactive?'view:View':'')+'):Promise<{dto:Dto;documents:Record<Locale,string>}>{\nconst e=nativeEnv as any;const dto=validate(await readGuardedDto(e,()=>e.TPW_CI_CLOCK,'+(interactive?'view.metadata?"1.2":"1.1"':'"1.0"')+'));const documents={} as Record<Locale,string>;for(const lang of ["tr","en"] as const)documents[lang]='+render+';'+(interactive?'const key=viewKey(view);':'')+'return validateRendered({schemaVersion:"'+schema+'",dto,documents'+(interactive?',view:key':'')+'}'+(interactive?',key':'')+');\n}\n';
   return s.slice(0,start)+replacement+s.slice(end);
  };
  writeFileSync(join(tmp,'signed.ts'),route(source,false));writeFileSync(join(tmp,'interactive.ts'),route(interactiveRoute(source),true));
  writeFileSync(join(tmp,'entry.ts'),"import {GET as signed} from './signed';\nimport {GET as interactive} from './interactive';\nexport default {async fetch(request:Request){const p=new URL(request.url).pathname.split('/');if(request.method!=='GET'||p.length!==3||!['tpw-ci-signed','tpw-ci-interactive'].includes(p[1]))return new Response(null,{status:404,headers:{'Cache-Control':'no-store'}});return (p[1]==='tpw-ci-signed'?signed:interactive)(request,{params:Promise.resolve({locale:p[2]})});}};");
  const bundle=await esbuild.build({...common,entryPoints:[join(tmp,'entry.ts')],outfile:join(tmp,'content.mjs'),plugins:[{name:'explicit-react-edge',setup(build){build.onResolve({filter:/^react-dom\/server$/},()=>({path:edge}))}}]});
  const inputs=Object.keys(bundle.metafile.inputs);
  assert.ok(inputs.some(x=>/react-dom-server[^/]*edge/.test(x)));assert.ok(!inputs.some(x=>/react-dom-server[^/]*node|local-text\/server\.mjs/.test(x)));assert.ok(inputs.some(x=>x.endsWith('/tur59-checkpoint-read.mjs')));
  if(rootOnly){phase='ROOT_PG16_BOOT';rootAuthority=await openRootAuthority({root,Resp,existingPins:[...pins,vars.TPW_SYNC_CI_PUBLIC_KEY,vars.TPW_SYNC_AUTHORITY_PUBLIC_KEY,vars.TPW_CHECKPOINT_PUBLIC_KEY]});Object.assign(vars,rootAuthority.bindings)}
  let witnesses;
  if(witnessOnly){
   phase='WITNESS_BOOT';
   assert.ok(rootAuthority);
   witnesses=await (progressOnly?openProgress:membershipOnly?openMembership:openWitnesses)({ci,tmp,common,baseWorker,esbuild,Miniflare,convertV4MiniflareOptions,Resp,issuerPin:vars.TPW_ROOT_ISSUER_PIN,existingPins:[...pins,vars.TPW_SYNC_CI_PUBLIC_KEY,vars.TPW_SYNC_AUTHORITY_PUBLIC_KEY,vars.TPW_CHECKPOINT_PUBLIC_KEY,vars.TPW_ROOT_ISSUER_PIN,vars.TPW_ROOT_READER_PIN]});
   const closeRoot=rootAuthority.close;rootAuthority.close=async()=>{try{await witnesses.close()}finally{await closeRoot()}};
   Object.assign(vars,witnesses.bindings);
  }
  phase='CONTENT_BOOT';
  // Fixture's fixed clock: independent of checkpoint state; never a production clock.
  const {slotWindow}=await import('../src/hourly.mjs'),clock=slotWindow('TPW2','2026112307').start+2;
  content=new Miniflare(convertV4MiniflareOptions({host:'127.0.0.1',port:3120,cf:false,workers:[{...baseWorker,name:'tpw-rollback-content-ci-only',modulesRoot:tmp,modules:[{type:'ESModule',path:join(tmp,'content.mjs')}],bindings:{...vars,TPW_CI_CLOCK:clock},d1Databases:{TPW_DB:'00000000-0000-0000-0000-000000000169'},serviceBindings:{TPW_CHECKPOINT:forward,...(rootOnly?{TPW_ROOT:rootAuthority.forward}:{}),...(witnessOnly?witnesses.services:{})}}]}));
  const base=(await content.ready).origin;assert.equal(base,'http://127.0.0.1:3120');
  const bindings=await content.getBindings(),db=bindings.TPW_DB;
  assert.equal(bindings.TPW_AUTHORITY_DB,undefined);assert.equal(bindings.TPW_CHECKPOINT_PRIVATE_PKCS8,undefined);
  phase='SEED';
  seed=await signedFixture(token,{platform:{env:{TPW_DB:db},dispose:async()=>{}},keys,newsKeys,nativeD1:true,onGeneration:async n=>{proofs.set(n.generation,n.generationSignature)}});
  assert.equal(seed.clock,clock);assert.equal(proofs.size,2);
  const state=async()=>{const c=await contentState(db);return {...c,generationSignature:proofs.get(c.generation)}};
  const init=await state();
  await adb.prepare('INSERT INTO checkpoint VALUES(1,1,?,?,?,?,?)').bind(init.generation,init.operation,init.epoch,init.headsHash,init.generationSignature).run();
  const advance=async(expected,c)=>adb.prepare('UPDATE checkpoint SET serial=serial+1,generation=?,operation=?,epoch=?,heads_hash=?,generation_signature=? WHERE singleton=1 AND serial=? AND generation<=? AND epoch<=? AND (generation<? OR epoch<?)').bind(c.generation,c.operation,c.epoch,c.headsHash,c.generationSignature,expected,c.generation,c.epoch,c.generation,c.epoch).run();
  const checked=async(status=200,path='/tpw-ci-signed/tr')=>{
   const res=await fetch(base+path,{headers:{'if-none-match':'"old"'},signal:AbortSignal.timeout(10000)});
   assert.equal(res.status,status,path);assert.match(res.headers.get('cache-control')||'',/no-store/);assert.match(res.headers.get('content-security-policy')||'',/script-src 'none'/);assert.match(res.headers.get('x-robots-tag')||'',/noindex/);
   const text=await res.text();if(status!==200)assert.equal(text,'');else assert.match(text,/data-renderer="react-static-ssr"/);return text;
  };
  const pass=n=>{cases.push(n);console.log('PASS TUR59 '+n)};
  if(rootOnly)await rootAuthority.initialize(init);
  if(witnessOnly)await witnesses.initialize(await rootAuthority.get());
  phase='BASELINE';
  assert.match(await checked(),/data-generation="2"/);
  const old=await snapshot(db);
  // Capture accepted real browser evidence before changing the disposable data.
  mkdirSync(dir,{recursive:true});browser=await require('@playwright/test').chromium.launch();
  for(const routeName of ['signed','interactive'])for(const [viewport,width,height] of [['desktop',1920,1080],['mobile',390,844]])for(const lang of ['tr','en']){
   const page=await browser.newPage({viewport:{width,height},isMobile:viewport==='mobile',hasTouch:viewport==='mobile'}),external=[],errors=[];
   try{
    page.on('pageerror',e=>errors.push(e.message));page.on('dialog',d=>{errors.push('dialog');void d.dismiss()});
    await page.route('**/*',r=>{const u=new URL(r.request().url());if(u.origin!==base){external.push(u.origin);return r.abort()}return r.continue()});
    const response=await page.goto(base+'/tpw-ci-'+routeName+'/'+lang);assert.equal(response.status(),200);assert.equal(await page.locator('html').getAttribute('lang'),lang);assert.equal(await page.locator('[data-generation]').getAttribute('data-generation'),'2');if(routeName==='interactive')assert.equal(await page.locator('[data-dto-version]').getAttribute('data-dto-version'),'1.1');assert.equal(await page.locator('[data-dp-state=DISABLED]').count(),1);
    for(const theme of ['dark','light']){if(theme==='light')await page.locator('#theme').check();const layout=await page.evaluate(()=>({viewport:document.documentElement.clientWidth,scroll:document.documentElement.scrollWidth}));assert.ok(layout.scroll<=layout.viewport+1);const file=routeName+'-'+viewport+'-'+lang+'-'+theme+'.png';await page.screenshot({path:join(dir,file),fullPage:true,animations:'disabled'});const bytes=readFileSync(join(dir,file));assert.deepEqual(external,[]);assert.deepEqual(errors,[]);visuals.push({file,bytes:bytes.length,sha256:createHash('sha256').update(bytes).digest('hex'),width,height,lang,theme,route:routeName,externalRequests:0,pageErrors:0})}
   }finally{await page.close()}
  }
  assert.equal(visuals.length,16);const chromium=browser.version();await browser.close();browser=undefined;
  if(rootOnly){
   phase=progressOnly?'TUR71_PROGRESS':membershipOnly?'TUR69_MEMBERSHIP':witnessOnly?'TUR67_WITNESS_AUTHORITY':'TUR65_ROOT_AUTHORITY';
   const boundary=progressOnly?await testProgress({witnesses,rootAuthority,db,adb,seed,state,init,old,snapshot,restore,advance,checked}):membershipOnly?await testMembership({witnesses,rootAuthority,checked}):witnessOnly?await testWitnesses({witnesses,rootAuthority,db,adb,seed,state,init,old,snapshot,restore,advance,checked}):await testRootAuthority({rootAuthority,db,adb,seed,state,init,old,snapshot,restore,advance,checked});
   assert.equal(seed.reads(),0);assert.equal(seed.diagnostics().requests,0);assert.equal(counts.globalDenied,0);
   phase='CLEANUP';await rootAuthority.close();rootAuthority=undefined;await seed.close();seed=undefined;await content.dispose();content=undefined;await auth.dispose();auth=undefined;
   for(const url of [base+'/tpw-ci-signed/tr','http://127.0.0.1:3119/checkpoint','http://127.0.0.1:3135/read'])await assert.rejects(fetch(url,{signal:AbortSignal.timeout(3000)}));
   writeFileSync(join(dir,'evidence.json'),JSON.stringify({head:sha,runtime:progressOnly?'native-post-rotation':membershipOnly?'native-membership':witnessOnly?'native-witness-quorum':'native-pg16-root',chromium,visualState:progressOnly?'BASELINE_BEFORE_PROGRESS_TESTS':membershipOnly?'BASELINE_BEFORE_MEMBERSHIP_TESTS':witnessOnly?'BASELINE_BEFORE_WITNESS_TESTS':'BASELINE_BEFORE_ROOT_TESTS',evidence:visuals},null,2)+'\n');
   writeFileSync(join(dir,progressOnly?'progress-boundary.json':membershipOnly?'membership-boundary.json':witnessOnly?'witness-authority-boundary.json':'root-authority-boundary.json'),JSON.stringify({head:sha,...boundary,counts,portsClosed:true,productionIAM:'NOT_VERIFIED',physicalCloudflareBackupRestore:'NOT_VERIFIED',productionClock:'NOT_VERIFIED',receiverLastByte:'NOT_VERIFIED',hydration:'NOT_RUN',release:'HARD_NO_GO'},null,2)+'\n');
   console.log(progressOnly?'PASS TUR71 post-rotation progression and bounded retry; common admin remains BLOCKED':membershipOnly?'PASS TUR69 fixed-root joint membership experiment; shared-admin rollback BLOCKED':witnessOnly?'PASS TUR67 conditional 3-of-4 witness acceptance; shared-admin rollback remains BLOCKED':'PASS TUR65 restricted PG16 root acceptance; root owner and superuser co-rollback remain BLOCKED');return;
  }
  if(revisionOnly){
   phase='TUR63_REVISION_AUTHORITY';
   const boundary=await testRevisionAuthority({db,adb,seed,state,init,old,snapshot,restore,advance,checked,transitionKeys,wrongKeys});
   assert.equal(seed.reads(),0);assert.equal(seed.diagnostics().requests,0);assert.equal(counts.globalDenied,0);
   phase='CLEANUP';await seed.close();seed=undefined;await content.dispose();content=undefined;await auth.dispose();auth=undefined;
   for(const url of [base+'/tpw-ci-signed/tr','http://127.0.0.1:3119/checkpoint','http://127.0.0.1:3135/read'])await assert.rejects(fetch(url,{signal:AbortSignal.timeout(3000)}));
   writeFileSync(join(dir,'evidence.json'),JSON.stringify({head:sha,runtime:'native-revision-checkpoint',chromium,visualState:'BASELINE_BEFORE_REVISION_TESTS',evidence:visuals},null,2)+'\n');
   writeFileSync(join(dir,'revision-authority-boundary.json'),JSON.stringify({head:sha,...boundary,counts,portsClosed:true,productionIAM:'NOT_VERIFIED',physicalCloudflareBackupRestore:'NOT_VERIFIED',productionClock:'NOT_VERIFIED',receiverLastByte:'NOT_VERIFIED',hydration:'NOT_RUN',release:'HARD_NO_GO'},null,2)+'\n');
   console.log('PASS TUR63 signed revision CAS acceptance; co-rollback remains BLOCKED');return;
  }
  phase='CHALLENGE_NEGATIVES';
  for(const m of ['replay','wrong-signer','unavailable']){mode=m;try{await checked(503);pass('checkpoint-'+m)}finally{mode='normal'}await checked()}
  const sig2=proofs.get(2);
  const setSig=async signature=>adb.prepare('UPDATE checkpoint SET generation_signature=? WHERE singleton=1').bind(signature).run();
  const wrongGeneration=sign(null,canonicalBytes(generationMessage(init.generation,init.previous_op,init.commit_sha,init.manifest_hash,init.operation,init.evidence_hash)),newsKeys.ci.privateKey).toString('base64url');
  try{await setSig(wrongGeneration);await checked(503);pass('wrong-generation-authority-key')}finally{await setSig(sig2)}await checked();
  const changeEvidence=async hash=>db.prepare('UPDATE tpw_news_projection_ops SET evidence_hash=? WHERE operation_id=?').bind(hash,init.operation).run();
  try{await changeEvidence('f'.repeat(64));await checked(503);pass('stale-receipt-evidence')}finally{await changeEvidence(init.evidence_hash)}await checked();
  phase='CONCURRENT_WRITER';
  let release,arrived;const released=new Promise(r=>{release=r}),arrival=new Promise(r=>{arrived=r});
  barrier={arrived,release:released};const pending=checked(503);
  try{
   await Promise.race([arrival,sleep(3000).then(()=>{throw Error('WRITER_BARRIER_TIMEOUT')})]);
   await seed.advance();const newer=await state();assert.equal(newer.generation,3);
   // Independent storage CAS: two concurrent writers using the same serial cannot both win.
   const both=await Promise.all([advance(1,newer),advance(1,newer)]);assert.deepEqual(both.map(x=>x.meta.changes).sort(),[0,1]);pass('concurrent-authority-cas');
  }finally{release()}
  await pending;pass('concurrent-content-authority-writer');
  assert.match(await checked(),/data-generation="3"/);const current=await snapshot(db);
  assert.equal((await advance(1,init)).meta.changes,0);pass('stale-authority-writer');
  phase='FULL_LOGICAL_ROLLBACK';
  try{await restore(db,old);await checked(503);await checked(503,'/tpw-ci-interactive/en?news=CURRENT');pass('complete-content-db-logical-snapshot-rollback')}finally{await restore(db,current)}assert.match(await checked(),/data-generation="3"/);
  const sig3=proofs.get(3);
  try{await setSig(sig2);await checked(503);pass('signed-old-generation-replay')}finally{await setSig(sig3)}await checked();
  phase='EPOCH_ROLLBACK';
  await seed.revoke();const revoked=await state();assert.equal(revoked.epoch,1);assert.equal((await advance(2,revoked)).meta.changes,1);await checked(503);
  const revokedSnapshot=await snapshot(db);
  try{await restore(db,current);assert.equal((await contentState(db)).epoch,0);await checked(503);pass('complete-epoch-rollback')}finally{await restore(db,revokedSnapshot)}await checked(503);
  assert.equal(cases.length,11);assert.equal(seed.reads(),0);assert.equal(seed.diagnostics().requests,0);assert.equal(counts.globalDenied,0);
  phase='CLEANUP';
  await seed.close();seed=undefined;await content.dispose();content=undefined;await auth.dispose();auth=undefined;
  for(const url of [base+'/tpw-ci-signed/tr','http://127.0.0.1:3119/checkpoint','http://127.0.0.1:3135/read'])await assert.rejects(fetch(url,{signal:AbortSignal.timeout(3000)}));
  writeFileSync(join(dir,'evidence.json'),JSON.stringify({head:sha,runtime:'native-checkpoint',chromium,evidence:visuals},null,2)+'\n');
  writeFileSync(join(dir,'anti-rollback-boundary.json'),JSON.stringify({head:sha,scope:'CI_ONLY_SEPARATE_WORKER_AND_D1_LOGICAL_ROLLBACK_DOMAIN',authority:'NONCE_BOUND_ED25519_CHECKPOINT',generationProof:'REQUEST_TIME_ED25519',contentTables:tables.length,oldSnapshotHash:old.hash,currentSnapshotHash:current.hash,revokedSnapshotHash:revokedSnapshot.hash,negativeCases:cases,counts,physicalCloudflareBackupRestore:'NOT_VERIFIED',independentProductionIAM:'NOT_VERIFIED',authorityRollback:'NOT_VERIFIED',receiverLastByte:'NOT_VERIFIED',productionClock:'NOT_VERIFIED',hydration:'NOT_RUN',release:'HARD_NO_GO',portsClosed:true},null,2)+'\n');
  console.log('PASS TUR59 independent local checkpoint rollback-domain acceptance '+JSON.stringify({cases:cases.length,counts,contentTables:tables.length}));
 }catch(error){console.error('TUR59_ANTI_ROLLBACK_FAIL_STAGE '+phase);throw error}
 finally{if(barrier){barrier.arrived();barrier=undefined}try{await browser?.close()}finally{try{await seed?.close()}finally{try{await content?.dispose()}finally{try{await auth?.dispose()}finally{try{await rootAuthority?.close()}finally{rmSync(tmp,{recursive:true,force:true})}}}}}}
}
