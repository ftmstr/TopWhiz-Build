/** Disposable CI-only D1 authority probe. No host DTO or HTML binding. */
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {generateKeyPairSync,createHash} from 'node:crypto';
import {mkdtempSync,readFileSync,writeFileSync,rmSync,mkdirSync} from 'node:fs';
import {join} from 'node:path';
import {interactiveRoute} from './tur48-interactive-route.mjs';
import {b64url} from '../src/revision-proofs.mjs';
export async function launchNativeD1({root,source,token,require,dir,sha,signedFixture}){
 const tmp=mkdtempSync(join(root,'apps/web/ci/.tpw-native-d1-'));
 let mf,seed,phase='RESOLVE';
 const counts={globalDenied:0},cases=[];
 try{
  const wrRequire=createRequire(require.resolve('wrangler'));
  const {Miniflare,convertV4MiniflareOptions,Response:LocalResponse}=wrRequire('miniflare');
  const esbuild=wrRequire('esbuild'),edge=require.resolve('react-dom/server.edge');
  const config=JSON.parse(readFileSync(join(root,'apps/web/dist/server/wrangler.json'),'utf8'));
  const keys=await Promise.all([0,1,2].map(()=>crypto.subtle.generateKey('Ed25519',true,['sign','verify'])));
  const pins=await Promise.all(keys.map(k=>crypto.subtle.exportKey('raw',k.publicKey).then(b64url)));
  const newsKeys={ci:generateKeyPairSync('ed25519'),authority:generateKeyPairSync('ed25519'),editor:generateKeyPairSync('ec',{namedCurve:'prime256v1'})};
  const pin=k=>k.publicKey.export({type:'spki',format:'der'}).subarray(-32).toString('base64url');
  const vars={TPW_MODE:'LOCAL_DRY_RUN',TPW_RELEASE_GATE:'CLOSED',TPW_GITHUB_WRITES:'DISABLED',TPW_EDITOR_PUBLIC_KEY:pins[0],TPW_LICENSE_PUBLIC_KEY:pins[1],TPW_REVOCATION_PUBLIC_KEY:pins[2],TPW_SYNC_CI_PUBLIC_KEY:pin(newsKeys.ci),TPW_SYNC_AUTHORITY_PUBLIC_KEY:pin(newsKeys.authority),TPW_SYNC_REPO_ID:111,TPW_SYNC_WORKFLOW_ID:222,TPW_EDITOR_PUBLIC_KEY_SPKI_B64:newsKeys.editor.publicKey.export({type:'spki',format:'der'}).toString('base64')};
  assert.equal(new Set([...pins,vars.TPW_SYNC_CI_PUBLIC_KEY,vars.TPW_SYNC_AUTHORITY_PUBLIC_KEY]).size,5);
  phase='TEMPLATE';
  const route=(s,interactive)=>{
   s=s.replace('@/ci/tpw-interactive-view','../tpw-interactive-view').replace('__TPW_CI_SECRET__',token);
   s='import {env as nativeEnv} from "cloudflare:workers";\nimport {readTpwNextDto} from "'+join(root,'services/tpw-orchestrator/src/next-read-dto.mjs')+'";\n'+(interactive?'import {renderInteractiveDocument} from "../tpw-interactive-document";\n':'import {renderSignedDocument} from "../tpw-signed-document";\n')+s;
   const start=s.indexOf('async function read('),end=s.indexOf('\nconst css=',start);assert.ok(start>=0&&end>start);
   const schema=interactive?'TPW_SIGNED_INTERACTIVE_V1':'TPW_SIGNED_RENDER_V1';
   const render=interactive?'renderInteractiveDocument(dto,lang,view)':'renderSignedDocument(dto,lang)';
   const replacement='async function read('+(interactive?'view:View':'')+'):Promise<{dto:Dto;documents:Record<Locale,string>}>{\n const e=nativeEnv as any;const c=await e.TPW_TEST_CONTROL.prepare("SELECT now_ms,fault FROM control WHERE id=1").first();if(!c||!Number.isSafeInteger(c.now_ms))throw Error("CI_CLOCK");await e.TPW_TEST_CONTROL.prepare("UPDATE control SET reads=reads+1 WHERE id=1").run();\n let dto:Dto;try{dto=validate(await readTpwNextDto(e,()=>c.now_ms,'+(interactive?'view.metadata?"1.2":"1.1"':'"1.1"')+'))}catch(error){const code=error instanceof Error?error.message:"";report(["REVISION_SIGNATURE_INVALID","EDITOR_SIGNATURE_INVALID","DEVICE_VIEW_BINDING","VIEW_RECEIPT","VIEW_DIGEST","DEVICE_VIEW_REVOKED","REVISION_GRANT_EXPIRED"].includes(code)?code:"NATIVE_D1_REJECT");throw error}\n if(c.fault==="render")throw Error("NATIVE_RENDER_FAULT");const documents={} as Record<Locale,string>;for(const lang of ["tr","en"] as const){documents[lang]='+render+'}if(c.fault==="envelope")documents.en=documents.tr;'+(interactive?'const key=viewKey(view);':'')+'return validateRendered({schemaVersion:"'+schema+'",dto,documents'+(interactive?',view:key':'')+'}'+(interactive?',key':'')+');\n}\n';
   return s.slice(0,start)+replacement+s.slice(end);
  };
  writeFileSync(join(tmp,'signed.ts'),route(source,false));writeFileSync(join(tmp,'interactive.ts'),route(interactiveRoute(source),true));
  writeFileSync(join(tmp,'entry.ts'),"import {GET as signed} from './signed';\nimport {GET as interactive} from './interactive';\nexport default {async fetch(request:Request){const u=new URL(request.url),p=u.pathname.split('/');if(request.method!=='GET'||p.length!==3||!['tpw-ci-signed','tpw-ci-interactive'].includes(p[1]))return new Response(null,{status:404,headers:{'Cache-Control':'no-store'}});return (p[1]==='tpw-ci-signed'?signed:interactive)(request,{params:Promise.resolve({locale:p[2]})});}};");
  phase='BUNDLE';
  const result=await esbuild.build({entryPoints:[join(tmp,'entry.ts')],outfile:join(tmp,'worker.mjs'),bundle:true,platform:'browser',format:'esm',target:'es2022',jsx:'automatic',conditions:['workerd','worker','browser'],define:{'process.env.NODE_ENV':'"production"'},external:['cloudflare:workers'],metafile:true,logLevel:'silent',plugins:[{name:'explicit-react-edge',setup(build){build.onResolve({filter:/^react-dom\/server$/},()=>({path:edge}))}}]});
  const inputs=Object.keys(result.metafile.inputs);
  for(const name of ['next-read-dto','local-unified-read','local-news-read','local-device-read','revision-proofs','editorial-proof'])assert.ok(inputs.some(x=>x.endsWith('/'+name+'.mjs')),'MISSING_NATIVE_VERIFIER '+name);
  assert.ok(inputs.some(x=>/react-dom-server[^/]*edge/.test(x)));assert.ok(!inputs.some(x=>/react-dom-server[^/]*node|local-text\/server\.mjs/.test(x)));
  const bytes=readFileSync(join(tmp,'worker.mjs'));
  phase='WORKERD_BOOT';
  const Resp=LocalResponse??Response;
  mf=new Miniflare(convertV4MiniflareOptions({host:'127.0.0.1',port:3118,cf:false,workers:[{name:'tpw-native-d1-ci-only',modulesRoot:tmp,modules:[{type:'ESModule',path:join(tmp,'worker.mjs')}],compatibilityDate:config.compatibility_date,compatibilityFlags:config.compatibility_flags??[],bindings:vars,d1Databases:{TPW_DB:'00000000-0000-0000-0000-000000000166',TPW_TEST_CONTROL:'00000000-0000-0000-0000-000000000167'},outboundService:async()=>{counts.globalDenied++;return new Resp(null,{status:403})}}]}));
  const ready=await mf.ready,base=ready.origin;assert.equal(base,'http://127.0.0.1:3118');
  phase='SEED';
  const bindings=await mf.getBindings(),db=bindings.TPW_DB,control=bindings.TPW_TEST_CONTROL;
  assert.equal(typeof db?.prepare,'function');assert.equal(typeof control?.prepare,'function');
  seed=await signedFixture(token,{platform:{env:{TPW_DB:db},dispose:async()=>{}},keys,newsKeys,nativeD1:true});
  await control.prepare('CREATE TABLE control(id INTEGER PRIMARY KEY, now_ms INTEGER NOT NULL, fault TEXT NOT NULL, reads INTEGER NOT NULL)').run();
  await control.prepare("INSERT INTO control VALUES(1,?,'none',0)").bind(seed.clock).run();
  const setFault=async fault=>control.prepare('UPDATE control SET fault=? WHERE id=1').bind(fault).run();
  const fixture={...seed,reads:async()=> (await control.prepare('SELECT reads FROM control WHERE id=1').first()).reads,renderFault:async bad=>setFault(bad?'render':'none'),envelopeFault:async bad=>setFault(bad?'envelope':'none'),expire:async bad=>control.prepare('UPDATE control SET now_ms=? WHERE id=1').bind(bad?seed.expiry:seed.clock).run()};
  fixture.adversarial=async(checked,path)=>{
   const test=async(name,mutate,restore)=>{try{await mutate();await checked(path,503,{'if-none-match':'"old"'});cases.push(name);console.log('PASS TUR56 native D1 negative '+name)}finally{await restore()}await checked(path)};
   const row=await db.prepare('SELECT proof_json FROM tpw_device_evidence WHERE revision_hash=?').bind(seed.rev).first();
   const setProof=async proof=>db.prepare('UPDATE tpw_device_evidence SET proof_json=? WHERE revision_hash=?').bind(proof,seed.rev).run();
   const wrong=()=>b64url(new Uint8Array(64));
   for(const name of ['editor-signature','grant-signature']){
    const p=JSON.parse(row.proof_json);if(name==='editor-signature')p.editorSignature=wrong();else p.grants[0].signature=wrong();
    await test(name,()=>setProof(JSON.stringify(p)),()=>setProof(row.proof_json));
   }
   const news=await db.prepare('SELECT document_json,sha256 FROM tpw_news_projection_rows WHERE operation_id=? AND path=?').bind(seed.operation,seed.newsPath).first();
   const d=JSON.parse(news.document_json);d.review.signature=wrong();const body=JSON.stringify(d,null,2)+'\n';
   const setNews=(text,hash)=>db.prepare('UPDATE tpw_news_projection_rows SET document_json=?,sha256=? WHERE operation_id=? AND path=?').bind(text,hash,seed.operation,seed.newsPath).run();
   await test('news-editor-signature',()=>setNews(body,createHash('sha256').update(body).digest('hex')),()=>setNews(news.document_json,news.sha256));
   await test('wrong-epoch',()=>db.prepare('UPDATE tpw_revision_authority SET epoch=1 WHERE singleton=1').run(),()=>db.prepare('UPDATE tpw_revision_authority SET epoch=0 WHERE singleton=1').run());
   await test('head-receipt-generation-mismatch',()=>db.prepare('UPDATE tpw_news_projection_head SET generation=1 WHERE singleton=1').run(),()=>db.prepare('UPDATE tpw_news_projection_head SET generation=2 WHERE singleton=1').run());
  };
  phase='NATIVE_D1_READ';
  const first=await fetch(base+'/tpw-ci-signed/tr',{signal:AbortSignal.timeout(10000)});assert.equal(first.status,200,'NATIVE_D1_FIRST_HTTP');assert.match(await first.text(),/data-generation="2"/);assert.equal(await fixture.reads(),1);assert.equal(seed.diagnostics().requests,0);assert.equal(seed.reads(),0);
  console.log('PASS TUR56 first native D1 verified React SSR; no host DTO or HTML');
  const close=async()=>{try{await seed.close()}finally{try{await mf.dispose();await assert.rejects(fetch(base+'/tpw-ci-signed/tr',{signal:AbortSignal.timeout(3000)}))}finally{rmSync(tmp,{recursive:true,force:true})}}};
  return {fixture,base,counts,close,finish:async()=>{assert.equal(cases.length,5);assert.equal(seed.reads(),0);assert.equal(seed.diagnostics().requests,0);assert.equal(counts.globalDenied,0);mkdirSync(dir,{recursive:true});writeFileSync(join(dir,'native-d1-boundary.json'),JSON.stringify({head:sha,renderer:'NATIVE_WORKERD_REACT_EDGE',authority:'NATIVE_D1_BINDING_WORKER_CRYPTO',hostDtoCalls:0,hostHtmlCalls:0,bundleBytes:bytes.length,edgeBundled:true,nodeRendererBundled:false,verifierAttempts:await fixture.reads(),negativeCases:cases,clock:'SEPARATE_DISPOSABLE_CI_CONTROL_D1_NOT_PRODUCTION',wholeDatabaseRollback:'NOT_VERIFIED',hydration:'NOT_RUN',receiverLastByte:'NOT_VERIFIED',release:'HARD_NO_GO'},null,2)+'\n')}};
 }catch(error){console.error('TUR56_NATIVE_D1_FAIL_STAGE '+phase);try{await seed?.close()}finally{try{await mf?.dispose()}finally{rmSync(tmp,{recursive:true,force:true})}}throw Error('TUR56_NATIVE_D1_'+phase)}
}
