/** Both signed models in one real local D1, one loopback HTTP response. */
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {readFileSync,mkdirSync,writeFileSync,rmSync,existsSync,readdirSync,mkdtempSync} from 'node:fs';
import http from 'node:http';
import {randomBytes,createHash,timingSafeEqual} from 'node:crypto';
import {spawn,spawnSync} from 'node:child_process';
import {setTimeout as sleep} from 'node:timers/promises';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {join,resolve,relative,extname} from 'node:path';
import {candidateDigest} from '../src/lineage.mjs';
import {canonicalBytes} from '../src/canonical.mjs';
import {b64url,grantMessage,editorMessage} from '../src/revision-proofs.mjs';
import {stageCandidates,claimStage} from '../src/staging.mjs';
import {slotWindow} from '../src/hourly.mjs';
import {appendReviewedRevision} from '../src/revision-ledger.mjs';
import {applyRevocation,revokeMessage} from '../src/revision-authority.mjs';
import {createNewsProjectionFixture} from './news-projection-d1.mjs';
import {projectLocalNews} from '../src/news-projection.mjs';
import {readTpwNextDto} from '../src/next-read-dto.mjs';
import {interactiveRoute} from './tur48-interactive-route.mjs';
import {testInteractive} from './tur48-interactive-browser.mjs';
import {testNewsContinuity} from './tur89-news-continuity.mjs';
import {testNewsMetadata} from './tur90-news-metadata.mjs';
import {launchNativeProbe} from './tur52-native-workerd.mjs';
import {launchNativeD1} from './tur56-native-d1.mjs';
import {runAntiRollback} from './tur59-anti-rollback.mjs';
const require=createRequire(new URL('../../../apps/web/package.json',import.meta.url));
const at='2026-11-23T00:00:00Z',hash='a'.repeat(64);
const makeDoc=async c=>({schemaVersion:'1.0',id:c.id,kind:c.kind,status:'APPROVED',title:{tr:'Sentetik teknik duyuru',en:'Synthetic technical announcement'},summary:{tr:'Bu yalnızca yerel çalıştırma için hazırlanmış sentetik bir kayıttır.',en:'This record exists only for synthetic local acceptance testing.'},body:{tr:'Tamamen kurgusal bir metindir; gerçek bir marka, ürün, olay veya haber iddiası içermez.',en:'This entirely synthetic sample does not make any real product, manufacturer or news claim.'},sources:[{...c.source,checkedAt:at,claimHash:hash},{url:'https://independent.example.net/lab',publisher:'Synthetic laboratory',rights:'LINK_ONLY',type:'INDEPENDENT',checkedAt:at,claimHash:hash}],review:{agent:'TPW2',decision:'APPROVED',factCheck:'VERIFIED',rightsCheck:'CLEARED',translationCheck:'VERIFIED',reviewedAt:at,evidenceHash:hash},media:[],publishedAt:at,sourceDigest:await candidateDigest(c),...(c.kind==='device'?{device:{...c.device,specifications:{screen:{value:'6.3',unit:'inch',sourceHash:hash}}}}:{})});
async function signedFixture(token,options={}){
 const {getPlatformProxy}=await import(pathToFileURL(require.resolve('wrangler')).href);
 const platform=options.platform??await getPlatformProxy({configPath:fileURLToPath(new URL('../wrangler.ci-d1.jsonc',import.meta.url)),persist:false,remoteBindings:false});
 let server;
 try{
  const db=platform.env.TPW_DB;
  for(const name of ['0001_tpw_stage.sql','0002_tpw_hourly.sql','0003_tpw_revisions.sql','0004_tpw_revision_proofs.sql','0005_tpw_revision_authority.sql','0006_tpw_local_news_projection.sql','0007_tpw_projection_evidence.sql','0008_tpw_device_evidence.sql'])for(const stmt of readFileSync(new URL('../migrations/'+name,import.meta.url),'utf8').replace(/^--[^\n]*$/gm,'').split(';').map(x=>x.trim()).filter(Boolean))await db.prepare(stmt).run();
  const keys=options.keys??await Promise.all([0,1,2].map(()=>crypto.subtle.generateKey('Ed25519',true,['sign','verify'])));
  const pins=await Promise.all(keys.map(k=>crypto.subtle.exportKey('raw',k.publicKey).then(b64url)));
  const env={TPW_DB:db,TPW_MODE:'LOCAL_DRY_RUN',TPW_RELEASE_GATE:'CLOSED',TPW_GITHUB_WRITES:'DISABLED',TPW_EDITOR_PUBLIC_KEY:pins[0],TPW_LICENSE_PUBLIC_KEY:pins[1],TPW_REVOCATION_PUBLIC_KEY:pins[2]};
  const sign=async(k,msg)=>b64url(await crypto.subtle.sign('Ed25519',k.privateKey,canonicalBytes(msg)));
  const slot='2026112307',clock=slotWindow('TPW2',slot).start+1,expiry=clock+3600000,scope={slot,owner:'synthetic-device-preview',guard:async()=>{}};
  let now=clock+1;
  await db.prepare("INSERT INTO tpw_hourly_run(slot,agent,state,owner,started_at,deadline) VALUES (?,'TPW2','RUNNING',?,?,?)").bind(slot,scope.owner,clock,slotWindow('TPW2',slot).end).run();
  const source={url:'https://official.example.org/synthetic',publisher:'Synthetic manufacturer',rights:'LINK_ONLY',type:'PRIMARY'};
  const append=async(id,region,screen,expectedHead,{epoch=0,grantExpiry=expiry,dbOverride=db,prepareOnly=false}={})=>{
   const c={id:'device_preview_'+id,kind:'device',source,observedAt:at,title:'Synthetic device preview',device:{brand:'Example',model:'Demo P',sku:'EX-001',region}};
   await stageCandidates(db,[c],clock,scope);
   const owned=await claimStage(db,c.id,crypto.randomUUID(),clock,slot);
   const article=await makeDoc(c);article.device.specifications.screen.value=screen;
   const grants=await Promise.all(article.sources.map(async s=>({expiresAt:grantExpiry,signature:await sign(keys[1],grantMessage(s,grantExpiry))})));
   const proof={epoch,grants,editorSignature:await sign(keys[0],editorMessage(article,expectedHead,slot,grants,epoch))};
   const retry=()=>appendReviewedRevision({env:{...env,TPW_DB:dbOverride},owned,article,expectedHead,scope,proof,nowFn:()=>now});
   if(prepareOnly)return {retry,article,proof};
   const result=await retry();
   return {result,article,proof,retry};
  };
  const first=await append('old','TR','6.1',null);
  const current=await append('new','TR','6.7',first.result.revisionHash);
  const other=await append('other','US','6.5',null);

  const news={kind:'news',source,observedAt:at,title:'Synthetic unified news'};
  const fixture=createNewsProjectionFixture(db,async c=>{
   const d=await makeDoc(c),label=c.id.includes('_a_')?'OLD':'CURRENT';
   d.title={tr:'Kurgusal '+label+' haber',en:'Fictional '+label+' news'};
   d.body.tr='Sentetik XSS sınaması: </template><img src="https://example.org/x" onerror="alert(1)"> ve &lt; metin.';
   return d;
  },news,options.newsKeys);
  const combined={...env,...fixture.env};
  // The news fixture has its own CI, authority and P256 editor pins; the device keys remain distinct.

  const n1=await fixture.signed(1,null,'a',301),r1=await projectLocalNews(n1);
  const n2=await fixture.signed(2,r1.operationId,'b',302),r2=await projectLocalNews(n2);
  if(options.onGeneration){await options.onGeneration(n1);await options.onGeneration(n2)}
  const expectedNewsIdentity=[...n2.files].sort(([a],[b])=>a.localeCompare(b)).map(([,bytes])=>({articleId:JSON.parse(bytes.toString('utf8')).id,documentSha256:createHash('sha256').update(bytes).digest('hex')}));
  const sourceNews=(snapshot,id)=>{
   const bytes=snapshot.files.get('content-approved/news/'+id+'.json');assert.ok(bytes);
   const doc=JSON.parse(bytes.toString('utf8'));assert.equal(doc.id,id);
   return {articleId:doc.id,documentSha256:createHash('sha256').update(bytes).digest('hex'),tr:{title:doc.title.tr,summary:doc.summary.tr,body:doc.body.tr},en:{title:doc.title.en,summary:doc.summary.en,body:doc.body.en}};
  };
  const expectedContinuityBefore=sourceNews(n2,'news_projection_b_b');
  const legacyDto=await readTpwNextDto(combined,()=>now),versionedDto=await readTpwNextDto(combined,()=>now,'1.1');
  assert.equal(legacyDto.schemaVersion,'1.0');assert.equal(versionedDto.schemaVersion,'1.1');
  assert.deepEqual(versionedDto.stories.map(({articleId,documentSha256})=>({articleId,documentSha256})),expectedNewsIdentity);
  assert.deepEqual(legacyDto,{...versionedDto,schemaVersion:'1.0',stories:versionedDto.stories.map(({articleId,documentSha256,...legacy})=>legacy)});
  const expectedMetadata=[...n2.files].sort(([a],[b])=>a.localeCompare(b)).map(([,bytes])=>{const doc=JSON.parse(bytes.toString('utf8'));return {articleId:doc.id,metadata:{publishedAt:doc.publishedAt,sourceDigest:doc.sourceDigest,sources:doc.sources.map(({publisher,url,type,rights,checkedAt})=>({publisher,url,type,rights,checkedAt}))}}});
  const metadataDto=await readTpwNextDto(combined,()=>now,'1.2');
  assert.equal(metadataDto.schemaVersion,'1.2');
  assert.deepEqual(metadataDto.stories.map(({articleId,metadata})=>({articleId,metadata})),expectedMetadata);
  assert.deepEqual(versionedDto,{...metadataDto,schemaVersion:'1.1',stories:metadataDto.stories.map(({metadata,...old})=>old)});
  await assert.rejects(readTpwNextDto(combined,()=>now,'1.3'),/NEXT_DTO_VERSION/);
  console.log('PASS TUR90 signed source metadata parity, v1.0/v1.1 compatibility, unsupported v1.3 denial');
  console.log('PASS TUR88 source-byte identity parity, v1.0 default compatibility and unsupported version denial');
  let reads=0,renderFault=false,envelopeFault=false;const counts={requests:0,hostDenied:0,methodOrPathDenied:0,authDenied:0,verified:0,verificationDenied:0,renderDenied:0};
  const send=(res,status,bytes=Buffer.alloc(0))=>{res.writeHead(status,{'Cache-Control':'private, no-store, max-age=0','Content-Type':'application/json; charset=utf-8','Content-Length':bytes.length,'X-Content-Type-Options':'nosniff'});res.end(bytes)};
  server=http.createServer(async(req,res)=>{
   counts.requests++;
   const got=Buffer.from(req.headers.authorization||''),want=Buffer.from('Bearer '+token);
   if(req.headers.host!=='127.0.0.1:3135'){counts.hostDenied++;send(res,403);return}
   if(req.method!=='GET'||req.url!=='/read'){counts.methodOrPathDenied++;send(res,403);return}
   if(got.length!==want.length||!timingSafeEqual(got,want)){counts.authDenied++;send(res,403);return}
   let dto;
   try{reads++;dto=await readTpwNextDto(combined,()=>now,req.headers["x-tpw-ci-view"]===undefined?"1.0":parseView(req.headers["x-tpw-ci-view"]).metadata?"1.2":"1.1");counts.verified++}catch{counts.verificationDenied++;send(res,503);return}
   try{
    if(renderFault)throw Error('SYNTHETIC_RENDER_FAILURE');
    const rawView=req.headers['x-tpw-ci-view'];let envelope;
    if(rawView!==undefined){
     if(typeof rawView!=='string')throw Error('VIEW_HEADER');
     const v=parseView(rawView);if(viewKey(v)!==rawView)throw Error('VIEW_CANONICAL');
     const documents={tr:renderInteractiveDocument(dto,'tr',v),en:renderInteractiveDocument(dto,'en',v)};
     envelope={schemaVersion:'TPW_SIGNED_INTERACTIVE_V1',dto,documents,view:rawView};
    }else{
     const documents={tr:renderSignedDocument(dto,'tr'),en:renderSignedDocument(dto,'en')};
     envelope={schemaVersion:'TPW_SIGNED_RENDER_V1',dto,documents};
    }
    // Negative contract test mutates only a synthetic response in this disposable host.
    if(envelopeFault)envelope.documents.en=envelope.documents.tr;
    const bytes=Buffer.from(JSON.stringify(envelope));if(bytes.length>2000000)throw Error('RENDER_LIMIT');
    send(res,200,bytes)
   }catch{counts.renderDenied++;send(res,503)}
  });
  if(!options.nativeD1)await new Promise((resolve,reject)=>{server.once('error',reject);server.listen(3135,'127.0.0.1',resolve)});
  const row=await db.prepare('SELECT path,document_json FROM tpw_news_projection_rows WHERE operation_id=? ORDER BY path LIMIT 1').bind(r2.operationId).first();
  const rev=current.result.revisionHash,saved=await db.prepare('SELECT article_json FROM tpw_device_evidence WHERE revision_hash=?').bind(rev).first();
  const originalNow=now;
  return {
   clock:originalNow,expiry,rev,expectedNewsIdentity,expectedContinuityBefore,expectedMetadata,operation:r2.operationId,newsPath:row.path,reads:()=>reads,diagnostics:()=>({...counts}),
   prepareDeviceRevision:(id,screen,previous)=>append(id,'TR',screen,previous,{prepareOnly:true}),renderFault:bad=>{renderFault=bad},envelopeFault:bad=>{envelopeFault=bad},
   readNative:async(rawView=null)=>{reads++;try{const v=rawView===null?null:parseView(rawView);if(v&&viewKey(v)!==rawView)throw Error("VIEW_CANONICAL");const dto=await readTpwNextDto(combined,()=>now,v?.metadata?"1.2":"1.1");counts.verified++;return {schemaVersion:'TPW_NATIVE_DTO_V1',dto,fault:renderFault?'render':envelopeFault?'envelope':'none'}}catch{counts.verificationDenied++;throw Error('NATIVE_DTO_DENIED')}},
   corruptNews:async bad=>db.prepare('UPDATE tpw_news_projection_rows SET document_json=? WHERE operation_id=? AND path=?').bind(bad?'{}':row.document_json,r2.operationId,row.path).run(),
   corruptDevice:async bad=>db.prepare('UPDATE tpw_device_evidence SET article_json=? WHERE revision_hash=?').bind(bad?'{}':saved.article_json,rev).run(),
   expire:bad=>{now=bad?expiry:originalNow},
   advance:async()=>{const n=await fixture.signed(3,r2.operationId,'c',303),result=await projectLocalNews(n);if(options.onGeneration)await options.onGeneration(n);return result},
   advanceContinuity:async()=>{
    const n=await fixture.signed(3,r2.operationId,'c',303,{continuity:true}),result=await projectLocalNews(n);
    if(options.onGeneration)await options.onGeneration(n);
    assert.equal(result.generation,3);
    const expected=sourceNews(n,expectedContinuityBefore.articleId);
    assert.notEqual(expected.documentSha256,expectedContinuityBefore.documentSha256);
    for(const lang of ['tr','en'])for(const field of ['title','summary','body'])assert.notEqual(expected[lang][field],expectedContinuityBefore[lang][field]);
    const legacy=await readTpwNextDto(combined,()=>now),currentDto=await readTpwNextDto(combined,()=>now,'1.1');
    assert.equal(legacy.generation,3);assert.equal(currentDto.schemaVersion,'1.1');assert.equal(legacy.schemaVersion,'1.0');
    assert.deepEqual(legacy,{...currentDto,schemaVersion:'1.0',stories:currentDto.stories.map(({articleId,documentSha256,...rest})=>rest)});
    const currentStory=currentDto.stories[0];assert.deepEqual(currentStory,{category:null,...expected});
    assert.equal(currentDto.stories.length,2);assert.equal(currentDto.stories.some(x=>x.articleId===expectedNewsIdentity[0].articleId),false);
    console.log('PASS TUR89 fixture generation 3 signed source parity and DTO1.0/1.1 compatibility');
    return expected;
   },
   revoke:async()=>{const t=await candidateDigest(grantMessage(current.article.sources[0],expiry));await applyRevocation({env,token:t,epoch:0,signature:await sign(keys[2],revokeMessage(t,0)),nowFn:()=>now})},
   close:async()=>{try{if(server.listening){server.closeAllConnections();await new Promise((resolve,reject)=>server.close(e=>e?reject(e):resolve()))}}finally{await platform.dispose()}}
  };
 }catch(e){try{if(server?.listening){server.closeAllConnections();await new Promise(r=>server.close(r))}}finally{await platform.dispose()}throw e}
}
const root=fileURLToPath(new URL('../../../',import.meta.url)),route=join(root,'apps/web/app/tpw-ci-signed'),leaf=join(route,'[locale]'),interactive=join(root,'apps/web/app/tpw-ci-interactive'),interactiveLeaf=join(interactive,'[locale]'),out=process.argv[2];
assert.ok(out&&process.platform==='linux');
// Compile only the frozen TSX component, outside either App Router build.
// The temporary module resides under apps/web for ordinary pnpm resolution.
const ts=require('typescript');
const rendererDir=mkdtempSync(join(root,'apps/web/ci/.tpw-render-'));
const {renderSignedDocument,renderInteractiveDocument,parseView,viewKey}=await (async()=>{
 try{
  const input=readFileSync(join(root,'apps/web/ci/tpw-signed-document.tsx'),'utf8');
  const result=ts.transpileModule(input,{fileName:'tpw-signed-document.tsx',reportDiagnostics:true,compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.ESNext,jsx:ts.JsxEmit.ReactJSX}});
  assert.equal((result.diagnostics||[]).filter(d=>d.category===ts.DiagnosticCategory.Error).length,0,'NODE_RENDERER_COMPILE');
  const modulePath=join(rendererDir,'document.mjs');writeFileSync(modulePath,result.outputText,{flag:'wx'});
  const mod=await import(pathToFileURL(modulePath).href);assert.equal(typeof mod.renderSignedDocument,'function');
  const compile=async(name,ext)=>{
   const input=readFileSync(join(root,'apps/web/ci',name+ext),'utf8').replace('from "./tur84-presentation"','from "./tur84-presentation.mjs"');
   const result=ts.transpileModule(input,{fileName:name+ext,reportDiagnostics:true,compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.ESNext,jsx:ts.JsxEmit.ReactJSX}});
   assert.equal((result.diagnostics||[]).filter(d=>d.category===ts.DiagnosticCategory.Error).length,0);
   const target=join(rendererDir,name+'.mjs');writeFileSync(target,result.outputText,{flag:'wx'});return import(pathToFileURL(target).href)
  };
  const presentation=await compile('tur84-presentation','.tsx');
  const classificationCases=[['6.7','6.7','same'],['6.7','6.1','different'],[null,null,'unknown'],[null,'6.7','unknown'],['6.7',null,'unknown']];
  for(const [a,b,want] of classificationCases)assert.equal(presentation.comparisonState(a,b),want,'TUR86_CLASSIFICATION');
  console.log('PASS TUR86 pure comparison classification 5/5 (separate from browser checks)');
  const view=await compile('tpw-interactive-view','.ts'),interactiveDoc=await compile('tpw-interactive-document','.tsx');
  assert.equal(typeof interactiveDoc.renderInteractiveDocument,'function');
  console.log('PASS TUR46 isolated Node React renderer loaded');return {...view,...interactiveDoc,renderSignedDocument:mod.renderSignedDocument};
 }finally{rmSync(rendererDir,{recursive:true,force:true})}
})();
const sha=spawnSync('git',['rev-parse','HEAD'],{cwd:root,encoding:'utf8'}).stdout.trim();assert.equal(sha,process.env.TOPWHIZ_EXPECTED_HEAD);
assert.equal(existsSync(route),false);assert.equal(existsSync(interactive),false);const token=randomBytes(32).toString('hex');
const source=readFileSync(join(root,'apps/web/ci/tpw-signed-route.ts'),'utf8');assert.equal(source.split('__TPW_CI_SECRET__').length,2);
const {chromium}=require('@playwright/test');
const run=async args=>{const c=spawn('pnpm',args,{cwd:root,stdio:'inherit',env:process.env});await new Promise((resolve,reject)=>{c.once('error',reject);c.once('exit',code=>code===0?resolve():reject(Error('BUILD_EXIT '+code)))})};
async function launch(args){const c=spawn('pnpm',args,{cwd:root,detached:true,stdio:'inherit',env:process.env});const done=new Promise((resolve,reject)=>{c.once('error',reject);c.once('exit',(code,signal)=>resolve({code,signal}))});return {c,done}}
// TUR39: use the actual frozen Vite-generated worker bundle in a CI-only
// Miniflare instance. TUR40: use an explicit service binding, not global fetch.
// Global outbound is denied; the named service permits one authenticated read.
async function launchBoundWorkerd(fixture){
 const wranglerPath=require.resolve('wrangler');
 const {unstable_getMiniflareWorkerOptions}=await import(pathToFileURL(wranglerPath).href);
 const mfRequire=createRequire(wranglerPath);
 const {Miniflare,convertV4MiniflareOptions,Response:LocalResponse}=mfRequire('miniflare');
 assert.equal(typeof convertV4MiniflareOptions,'function');
 const serverDir=join(root,'apps/web/dist/server'),configPath=join(serverDir,'wrangler.json');
 const config=JSON.parse(readFileSync(configPath,'utf8'));
 assert.equal(config.name,'topwhiz-tur011-synthetic-local-only');
 assert.equal(config.workers_dev,false);
 assert.equal(config.cache?.enabled,false);
 const main=resolve(serverDir,config.main);
 assert.equal(main,join(serverDir,'index.js'));
 const opts=unstable_getMiniflareWorkerOptions(configPath);
 assert.equal(opts.externalWorkers.length,0);
 const {modulesRules,...workerOptions}=opts.workerOptions;
 // v5 requires explicit module entries instead of recursive rules.
 const types={'.js':'ESModule','.mjs':'ESModule','.wasm':'CompiledWasm'};
 const paths=readdirSync(serverDir,{recursive:true}).map(x=>join(serverDir,x)).filter(x=>Object.hasOwn(types,extname(x)));
 assert.ok(paths.includes(main));const modules=[main,...paths.filter(x=>x!==main).sort()].map(path=>({type:types[extname(path)],path}));
 assert.ok(modules.length>1);
 const fixed='http://127.0.0.1:3135/read',counts={forwarded:0,denied:0,globalDenied:0};
 const Resp=LocalResponse??Response;
 const allowed=req=>{
  const got=Buffer.from(req.headers.get('authorization')||''),want=Buffer.from('Bearer '+token);
  return req.method==='GET'&&req.url===fixed&&got.length===want.length&&timingSafeEqual(got,want);
 };
 const outbound=async req=>{
  if(!allowed(req)){counts.denied++;return new Resp(null,{status:403,headers:{'Cache-Control':'no-store'}})}
  counts.forwarded++;
  try{
   const rawView=req.headers.get('x-tpw-ci-view');
   const viewHeaders=rawView===null?{}:{'X-TPW-CI-View':viewKey(parseView(rawView))};
   if(rawView!==null&&viewHeaders['X-TPW-CI-View']!==rawView)return new Resp(null,{status:503,headers:{'Cache-Control':'no-store'}});
   const res=await fetch(fixed,{method:'GET',headers:{Authorization:'Bearer '+token,Accept:'application/json','Cache-Control':'no-store',...viewHeaders},cache:'no-store',redirect:'error',signal:AbortSignal.timeout(5000)});
   if(![200,403,503].includes(res.status))return new Resp(null,{status:503,headers:{'Cache-Control':'no-store'}});
   const rawLength=res.headers.get('content-length');const size=rawLength===null?NaN:Number(rawLength);
   if(!Number.isSafeInteger(size)||size<0||size>2000000){await res.body?.cancel();return new Resp(null,{status:503,headers:{'Cache-Control':'no-store'}})}
   const bytes=await res.arrayBuffer();if(bytes.byteLength!==size)return new Resp(null,{status:503,headers:{'Cache-Control':'no-store'}});
   return new Resp(bytes.byteLength?bytes:null,{status:res.status,headers:{'Cache-Control':res.headers.get('cache-control')||'','Content-Type':res.headers.get('content-type')||'','X-Content-Type-Options':'nosniff'}});
  }catch{return new Resp(null,{status:503,headers:{'Cache-Control':'no-store'}})}
 };
 const before=(await fixture.reads());
 for(const req of [new Request(fixed),new Request(fixed,{method:'POST',headers:{Authorization:'Bearer '+token}}),new Request(fixed+'?x=1',{headers:{Authorization:'Bearer '+token}}),new Request('http://127.0.0.1:3136/read',{headers:{Authorization:'Bearer '+token}}),new Request('https://example.invalid/read',{headers:{Authorization:'Bearer '+token}})]){const res=await outbound(req);assert.equal(res.status,403);assert.equal((await res.arrayBuffer()).byteLength,0)}
 assert.equal(counts.denied,5);assert.equal(counts.forwarded,0);assert.equal((await fixture.reads()),before);
 console.log('PASS TUR39 scoped outbound denial preflight (wrong auth, method, query, port, external host)');
 const denyGlobal=async()=>{counts.globalDenied++;return new Resp(null,{status:403,headers:{'Cache-Control':'no-store'}})};
 const options=convertV4MiniflareOptions({host:'127.0.0.1',port:3116,cf:false,workers:[{...workerOptions,modulesRoot:serverDir,modules,serviceBindings:{...workerOptions.serviceBindings,TPW_CI_READ:outbound},outboundService:denyGlobal}]});
 const mf=new Miniflare(options);
 try{
  const url=await mf.ready;assert.equal(url.hostname,'127.0.0.1');assert.equal(url.port,'3116');
  // Single configured Worker; V4-to-V5 conversion does not preserve the config name for this lookup.
  const bindings=await mf.getBindings();assert.equal(typeof bindings.TPW_CI_READ?.fetch,'function');
  const beforeBinding=(await fixture.reads());
  for(const req of [new Request(fixed),new Request(fixed,{method:'POST',headers:{Authorization:'Bearer '+token}}),new Request(fixed+'?x=1',{headers:{Authorization:'Bearer '+token}}),new Request('http://127.0.0.1:3136/read',{headers:{Authorization:'Bearer '+token}}),new Request('https://example.invalid/read',{headers:{Authorization:'Bearer '+token}})]){
   const res=await bindings.TPW_CI_READ.fetch(req);assert.equal(res.status,403);assert.equal((await res.arrayBuffer()).byteLength,0)
  }
  assert.equal(counts.denied,10);assert.equal(counts.forwarded,0);assert.equal((await fixture.reads()),beforeBinding);
  console.log('PASS TUR40 actual workerd bundle and named binding five negative requests, no bridge reads');
  // Positive binding preflight distinguishes a functioning host binding from a route-side failure.
  const positive=await bindings.TPW_CI_READ.fetch(new Request(fixed,{headers:{Authorization:'Bearer '+token,Accept:'application/json','Cache-Control':'no-store'},redirect:'error',signal:AbortSignal.timeout(5000)}));
  assert.equal(positive.status,200,'BINDING_AUTHENTICATED_PREFLIGHT');assert.match(positive.headers.get('cache-control')||'',/no-store/);const positiveEnvelope=await positive.json();assert.equal(positiveEnvelope.schemaVersion,'TPW_SIGNED_RENDER_V1');assert.equal(positiveEnvelope.dto.generation,2);assert.match(positiveEnvelope.documents.tr,/data-renderer="react-static-ssr"/);
  assert.equal(counts.forwarded,1);assert.equal(counts.denied,10);assert.equal(counts.globalDenied,0);assert.equal((await fixture.reads()),beforeBinding+1);
  console.log('PASS TUR42 authenticated Miniflare binding preflight, exactly one verified D1 read');
  return {mf,counts,forwardedBeforeRuntime:counts.forwarded}
 }
 catch(e){console.log('TUR42 binding launch counters '+JSON.stringify(counts));await mf.dispose();throw e}
}
async function stop(p,base){if(p.mf){await p.mf.dispose();await assert.rejects(fetch(base+'/tpw-ci-signed/tr',{signal:AbortSignal.timeout(3000)}));return}
try{process.kill(-p.c.pid,'SIGTERM')}catch(e){if(e.code!=='ESRCH')throw e}if(await Promise.race([p.done.then(()=>true),sleep(5000).then(()=>false)])===false){try{process.kill(-p.c.pid,'SIGKILL')}catch(e){if(e.code!=='ESRCH')throw e}await p.done}
 await assert.rejects(fetch(base+'/tpw-ci-signed/tr',{signal:AbortSignal.timeout(3000)}));}
async function testRuntime(runtime,fixture,base,dir){
 const path=base+'/tpw-ci-signed/tr';mkdirSync(dir,{recursive:true});
 if(runtime!=='native-d1'){
 const authless=await fetch('http://127.0.0.1:3135/read');assert.equal(authless.status,403);assert.equal((await authless.arrayBuffer()).byteLength,0);
 const direct=await fetch('http://127.0.0.1:3135/read',{headers:{Authorization:'Bearer '+token},cache:'no-store',redirect:'error',signal:AbortSignal.timeout(5000)});
 assert.equal(direct.status,200,'DIRECT_AUTHENTICATED_BRIDGE_NOT_READY '+runtime);assert.match(direct.headers.get('cache-control')||'',/no-store/);
 const directEnvelope=await direct.json();assert.equal(directEnvelope.schemaVersion,'TPW_SIGNED_RENDER_V1');assert.equal(directEnvelope.dto.generation,2);assert.match(directEnvelope.documents.en,/data-generation="2"/);
 const beforeReady=fixture.diagnostics();console.log('PASS TUR38 direct authenticated bridge preflight '+runtime);
 let ready;
 for(let i=0;i<100;i++){try{ready=await fetch(path,{signal:AbortSignal.timeout(2000)});if(ready.status===200)break}catch{}await sleep(500)}
 const afterReady=fixture.diagnostics();
 console.log('TUR38 bridge readiness counters '+runtime+' '+JSON.stringify(Object.fromEntries(Object.keys(afterReady).map(k=>[k,afterReady[k]-beforeReady[k]]))));
 assert.equal(ready?.status,200,'SIGNED_RUNTIME_NOT_READY '+runtime);
 }
 const checked=async(url=path,status=200,headers={})=>{
  const res=await fetch(url,{headers,cache:'no-store'});assert.equal(res.status,status);
  assert.match(res.headers.get('cache-control')||'',/no-store/);assert.match(res.headers.get('x-robots-tag')||'',/noindex/);
  const csp=res.headers.get('content-security-policy')||'';assert.match(csp,/script-src 'none'/);assert.match(csp,/connect-src 'none'/);
  const body=await res.text();if(status!==200)assert.equal(body,'');else assert.ok(!body.includes(token)&&!body.includes('TPW_EDITOR_PUBLIC_KEY')&&!body.includes('proof_json'));
  return body;
 };
 const before=(await fixture.reads());assert.match(await checked(),/data-generation="2"/);assert.match(await checked(path,200,{'if-none-match':'"old"','authorization':'Bearer client-controlled'}),/data-generation="2"/);assert.equal((await fixture.reads())-before,2);
 await checked(base+'/tpw-ci-signed/zz',404);await checked(path+'?generation=1',400);
 const browser=await chromium.launch(),evidence=[];
 try{
  for(const [name,width,height] of [['desktop',1920,1080],['mobile',390,844]])for(const lang of ['tr','en']){
   const page=await browser.newPage({viewport:{width,height},isMobile:name==='mobile',hasTouch:name==='mobile'}),external=[],errors=[];
   page.on('pageerror',e=>errors.push(e.message));page.on('dialog',d=>{errors.push('dialog');void d.dismiss()});
   await page.route('**/*',r=>{const u=new URL(r.request().url());if(u.origin!==base||!['/tpw-ci-signed/tr','/tpw-ci-signed/en','/tpw-ci-signed/css'].includes(u.pathname)){external.push(u.href);return r.abort()}return r.continue()});
   try{
    const res=await page.goto(base+'/tpw-ci-signed/'+lang);assert.equal(res.status(),200);assert.equal(await page.locator('html').getAttribute('lang'),lang);
    assert.equal(await page.locator('[data-generation]').getAttribute('data-generation'),'2');assert.equal(await page.locator('[data-renderer=react-static-ssr]').count(),1);assert.equal(await page.locator('#news article').count(),2);assert.equal(await page.locator('#phones article').count(),2);
    assert.ok((await page.locator('#news h3').allTextContents()).every(x=>x.includes('CURRENT')));
    assert.match(await page.locator('#compare').innerText(),/6\.7 inch/);assert.match(await page.locator('#compare').innerText(),/6\.5 inch/);assert.doesNotMatch(await page.locator('#compare').innerText(),/6\.1 inch/);
    assert.match(await page.locator('#compare').innerText(),lang==='tr'?/Bilinmiyor/:/Unknown/);assert.equal(await page.locator('[data-dp-state=DISABLED]').count(),1);
    assert.equal(await page.locator('[data-category-filtering=false]').count(),1);assert.equal(await page.locator('#phones meter').count(),2);assert.deepEqual(await page.locator('#phones meter').evaluateAll(ms=>ms.map(m=>[m.value,m.max])),[[1,7],[1,7]]);assert.equal(await page.locator('#compare tr[data-known-difference=true]').count(),1);assert.equal(await page.locator('#compare td[data-unknown=true]').count(),12);assert.equal(await page.locator('#dp .method div').count(),3);
    if(name==='mobile'){const menu=page.locator('details.mobile');assert.equal(await menu.locator('nav').isVisible(),false);await menu.locator('summary').click();assert.equal(await menu.locator('nav').isVisible(),true);await menu.locator('summary').click();assert.equal(await menu.locator('nav').isVisible(),false)}
    assert.equal(await page.locator('script,img,iframe,video,object,embed,form,[style]').count(),0);
    if(lang==='tr'){await page.locator('#news summary').first().click();assert.match(await page.locator('#news details p').first().innerText(),/<\/template><img/);await page.locator('#news summary').first().click()}
    const backgrounds=new Set();
    for(const theme of ['dark','light']){
     if(theme==='light')await page.locator('#theme').check();
     const bg=await page.locator('.tpw37').evaluate(el=>getComputedStyle(el).backgroundColor);backgrounds.add(bg);
     const layout=await page.evaluate(()=>({viewport:document.documentElement.clientWidth,scroll:document.documentElement.scrollWidth}));assert.ok(layout.scroll<=layout.viewport+1);assert.deepEqual(external,[]);assert.deepEqual(errors,[]);
     await page.evaluate(()=>scrollTo(0,0));const file=name+'-'+lang+'-'+theme+'.png';await page.screenshot({path:join(dir,file),fullPage:true,animations:'disabled'});const bytes=readFileSync(join(dir,file));
     evidence.push({file,bytes:bytes.length,sha256:createHash('sha256').update(bytes).digest('hex'),lang,theme,width,height,layout,externalRequests:0,pageErrors:0});
    }
    assert.equal(backgrounds.size,2);
   }finally{await page.close()}
  }
  // Separate browser probe: actual CSP enforcement, not just the header.
  const probe=await browser.newPage();try{
   await probe.goto(path);
   const result=await probe.evaluate(async()=>{
    const violations=[];document.addEventListener('securitypolicyviolation',e=>violations.push(e.effectiveDirective));
    const script=document.createElement('script');script.textContent='window.tpwCspExecuted=true';document.body.append(script);
    let blocked=false;try{await fetch('http://127.0.0.1:3135/read')}catch{blocked=true}
    await new Promise(r=>setTimeout(r,250));return {executed:Reflect.get(window,'tpwCspExecuted')===true,blocked,violations};
   });
   assert.equal(result.executed,false);assert.equal(result.blocked,true);assert.ok(result.violations.some(x=>x.startsWith('script-src')));assert.ok(result.violations.includes('connect-src'));
  }finally{await probe.close()}
  await testInteractive({browser,fixture,base,runtime,dir:join(dir,'interactive'),sha,token});
  const beforeFault=fixture.diagnostics();await fixture.renderFault(true);await checked(path,503);await fixture.renderFault(false);await checked();
  if(runtime!=='native-workerd'&&runtime!=='native-d1')assert.equal(fixture.diagnostics().renderDenied-beforeFault.renderDenied,1);
  await fixture.envelopeFault(true);await checked(path,503);await fixture.envelopeFault(false);await checked();
  console.log('PASS renderer '+runtime+' renderer failure and wrong-language envelope fail closed');
  await fixture.corruptNews(true);await checked(path,503,{'if-none-match':'"old"'});await fixture.corruptNews(false);await checked();
  await fixture.corruptDevice(true);await checked(path,503);await fixture.corruptDevice(false);await checked();
  await fixture.expire(true);await checked(path,503);await fixture.expire(false);await checked();
  if(runtime==='native-d1')await fixture.adversarial(checked,path);
  const metadata90=await testNewsMetadata({browser,fixture,base,runtime,dir:join(dir,'interactive')});
  const continuity=await testNewsContinuity({browser,fixture,base,runtime,dir:join(dir,'interactive')});
  const interactiveReport=join(dir,'interactive','evidence.json'),priorReport=JSON.parse(readFileSync(interactiveReport,'utf8'));
  assert.equal(priorReport.head,sha);assert.equal(priorReport.runtime,runtime);assert.equal(priorReport.tur88.pass,49);assert.ok(!priorReport.tur89);
  writeFileSync(interactiveReport,JSON.stringify({...priorReport,tur89:continuity,tur90:metadata90},null,2)+'\n');
  assert.match(await checked(),/data-generation="3"/);assert.match(await checked(base+'/tpw-ci-interactive/tr?news=CURRENT'),/data-generation="3"/);await checked(base+'/tpw-ci-interactive/tr?article='+encodeURIComponent(fixture.expectedNewsIdentity[0].articleId),404);await checked(base+'/tpw-ci-interactive/tr?story=2-1',404);console.log('PASS TUR88 '+runtime+' removed identity and previous position fail closed after generation advance');
  await fixture.revoke();await checked(path,503,{'if-none-match':'"old"'});await checked(base+'/tpw-ci-signed/en',503);await checked(base+'/tpw-ci-interactive/tr?news=CURRENT',503);
  assert.equal(evidence.length,8);writeFileSync(join(dir,'evidence.json'),JSON.stringify({head:sha,runtime,chromium:browser.version(),renderer:'REACT_STATIC_SSR',rendererBoundary:runtime==='native-d1'?'NATIVE_WORKERD_REACT_EDGE_AND_D1':runtime==='native-workerd'?'NATIVE_WORKERD_REACT_EDGE':'ISOLATED_NODE_CI_BRIDGE',rendererFaultEmpty503:true,invalidEnvelopeEmpty503:true,hydration:'NOT_REQUESTED_SCRIPT_NONE',signedD1Integration:runtime==='native-d1'?'NATIVE_D1_BINDING_WORKER_CRYPTO':runtime==='native-workerd'?'REQUEST_TIME_VERIFIED_DTO_ONLY_HOST':'REQUEST_TIME_LOCAL_CI_BRIDGE',transport:runtime==='native-d1'?'NO_DTO_HOST_BINDING':runtime==='native-workerd'?'DTO_ONLY_NAMED_MINIFLARE_BINDING':runtime==='workerd'?'NAMED_MINIFLARE_SERVICE_BINDING_CI_ONLY':'DIRECT_NODE_LOOPBACK',cspEnforcement:'BROWSER_INLINE_SCRIPT_AND_CONNECT_DENIED',noStore:true,invalidEmpty503:true,generationAdvance:true,epochRevocation:true,expiredProof:true,receiverLastByte:'NOT_VERIFIED',evidence},null,2)+'\n');
  console.log('PASS renderer '+runtime+' React static SSR signed D1 HTTP, generation, corruption, expiry, signed epoch, empty 503, no-store, browser CSP, 8 PNG');
 }finally{await browser.close()}
}
if(process.env.TOPWHIZ_ANTI_ROLLBACK_ONLY==='1'||process.env.TOPWHIZ_REVISION_ONLY==='1'||process.env.TOPWHIZ_ROOT_ONLY==='1'||process.env.TOPWHIZ_WITNESS_ONLY==='1'||process.env.TOPWHIZ_MEMBERSHIP_ONLY==='1'||process.env.TOPWHIZ_PROGRESS_ONLY==='1'){
 await runAntiRollback({root,source,token,require,dir:out,sha,signedFixture,revisionOnly:process.env.TOPWHIZ_REVISION_ONLY==='1',rootOnly:process.env.TOPWHIZ_ROOT_ONLY==='1'||process.env.TOPWHIZ_WITNESS_ONLY==='1'||process.env.TOPWHIZ_MEMBERSHIP_ONLY==='1'||process.env.TOPWHIZ_PROGRESS_ONLY==='1',witnessOnly:process.env.TOPWHIZ_WITNESS_ONLY==='1'||process.env.TOPWHIZ_MEMBERSHIP_ONLY==='1'||process.env.TOPWHIZ_PROGRESS_ONLY==='1',membershipOnly:process.env.TOPWHIZ_MEMBERSHIP_ONLY==='1'||process.env.TOPWHIZ_PROGRESS_ONLY==='1',progressOnly:process.env.TOPWHIZ_PROGRESS_ONLY==='1'});
}else if(process.env.TOPWHIZ_NATIVE_D1_ONLY==='1'){
 const proc=await launchNativeD1({root,source,token,require,dir:out,sha,signedFixture});
 try{await testRuntime('native-d1',proc.fixture,proc.base,join(out,'native-d1'));assert.equal(proc.counts.globalDenied,0);assert.equal(proc.fixture.diagnostics().requests,0);await proc.finish();console.log('PASS TUR56 native D1 and Worker crypto request-time acceptance; no DTO host calls');}
 finally{await proc.close()}
}else if(process.env.TOPWHIZ_NATIVE_PROBE_ONLY==='1'){
 const fixture=await signedFixture(token);let proc;
 try{proc=await launchNativeProbe({root,source,fixture,token,require,dir:out,sha});await testRuntime('native-workerd',fixture,proc.base,join(out,'native-workerd'));assert.ok(proc.counts.forwarded>0);assert.equal(proc.counts.globalDenied,0);console.log('PASS TUR52 native workerd React edge static SSR, DTO-only binding '+JSON.stringify(proc.counts));}
 finally{try{if(proc)await proc.close()}finally{await fixture.close();await assert.rejects(fetch('http://127.0.0.1:3135/read',{signal:AbortSignal.timeout(3000)}))}}
}else{
mkdirSync(route);try{
 mkdirSync(leaf);writeFileSync(join(leaf,'route.ts'),source.replace('__TPW_CI_SECRET__',token),{flag:'wx'});
 mkdirSync(interactive);mkdirSync(interactiveLeaf);writeFileSync(join(interactiveLeaf,'route.ts'),interactiveRoute(source).replace('__TPW_CI_SECRET__',token),{flag:'wx'});
 for(const runtime of ['next','workerd']){
  if(runtime==='workerd'){
   const gate=spawnSync('node',['scripts/tur011-workerd-config-gate.mjs'],{cwd:root,stdio:'inherit'});assert.equal(gate.status,0);
   // Only the temporary workerd route imports the runtime binding. Next source stays unchanged.
   const routeFile=join(leaf,'route.ts'),nextSource=readFileSync(routeFile,'utf8');
   const from='r=await fetch(bridge,{headers:{Authorization:"Bearer "+secret,Accept:"application/json","Cache-Control":"no-store"},cache:"no-store",redirect:"error",signal:AbortSignal.timeout(5000)})';
   const to=`let binding:{fetch(request:Request):Promise<Response>}|undefined;
   try{binding=(tpwCiEnv as unknown as {TPW_CI_READ?:{fetch(request:Request):Promise<Response>}})?.TPW_CI_READ}
   catch(error){report("BINDING_ENV_ACCESS");throw error}
   if(!binding||typeof binding.fetch!=="function"){report("BINDING_MISSING");throw Error("BINDING_MISSING")}
   // The real Worker failed inside Request initialization before the binding was invoked.
   // Use the minimal GET Request shape; the trusted host adapter rejects redirects and
   // independently aborts its fixed loopback fetch at five seconds.
   let request:Request;
   try{request=new Request(bridge,{method:"GET",headers:{Authorization:"Bearer "+secret,Accept:"application/json","Cache-Control":"no-store"}})}
   catch(error){report("BINDING_REQUEST_INIT_MINIMAL");throw error}
   let timer:ReturnType<typeof setTimeout>|undefined;
   try{
    r=await Promise.race([binding.fetch(request),new Promise<Response>((_,reject)=>{timer=setTimeout(()=>{report("BINDING_DEADLINE");reject(Error("BINDING_DEADLINE"))},5000)})])
   }catch(error){report("BINDING_FETCH_REJECTED");throw error}
   finally{if(timer!==undefined)clearTimeout(timer)}`;
   assert.equal(nextSource.split(from).length,2,'SIGNED_TRANSPORT_SOURCE_MATCH');
   writeFileSync(routeFile,'import {env as tpwCiEnv} from "cloudflare:workers";\n'+nextSource.replace(from,to));
   const interFile=join(interactiveLeaf,'route.ts'),interSource=readFileSync(interFile,'utf8');
   const header='Accept:"application/json","Cache-Control":"no-store"',extra=header+',"X-TPW-CI-View":key';
   const interFrom=from.replace(header,extra),interTo=to.replace(header,extra);
   assert.equal(interSource.split(interFrom).length,2);
   writeFileSync(interFile,'import {env as tpwCiEnv} from "cloudflare:workers";\n'+interSource.replace(interFrom,interTo));
  }
  await run(['--filter','@topwhiz/web',runtime==='next'?'build':'build:workerd']);
  const base='http://127.0.0.1:'+(runtime==='next'?3134:3116),fixture=await signedFixture(token);let proc;
  try{proc=runtime==='next'?await launch(['--filter','@topwhiz/web','exec','next','start','-H','127.0.0.1','-p','3134']):await launchBoundWorkerd(fixture);await testRuntime(runtime,fixture,base,join(out,runtime));if(runtime==='workerd'){assert.ok(proc.counts.forwarded>proc.forwardedBeforeRuntime,'ROUTE_MUST_FORWARD_BEYOND_PREFLIGHT');assert.equal(proc.counts.denied,10);assert.equal(proc.counts.globalDenied,0);console.log('PASS TUR40 named binding authenticated calls '+proc.counts.forwarded+'; unrelated destinations denied')}}
  finally{try{if(proc?.counts)console.log('TUR40 service binding counters '+JSON.stringify(proc.counts));if(proc)await stop(proc,base)}finally{await fixture.close();await assert.rejects(fetch('http://127.0.0.1:3135/read',{signal:AbortSignal.timeout(3000)}))}}
  console.log('PASS TUR37 '+runtime+' runtime and private bridge ports closed');
 }
}finally{rmSync(route,{recursive:true,force:true});rmSync(interactive,{recursive:true,force:true})}
}
assert.equal(existsSync(route),false);assert.equal(existsSync(interactive),false);
