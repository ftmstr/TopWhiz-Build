/** TUR52 isolated feasibility: actual workerd renders React; host returns verified DTO only.
 * No deployment, no production route, no fallback renderer, no persisted credentials. */
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {mkdtempSync,readFileSync,writeFileSync,rmSync,mkdirSync} from 'node:fs';
import {join} from 'node:path';
import {timingSafeEqual,createHash} from 'node:crypto';
import {interactiveRoute} from './tur48-interactive-route.mjs';
const replace=(s,a,b)=>{assert.equal(s.split(a).length,2,'NATIVE_TEMPLATE_DRIFT');return s.replace(a,b)};
export async function launchNativeProbe({root,source,fixture,token,require,dir,sha}){
 const tmp=mkdtempSync(join(root,'apps/web/ci/.tpw-native-'));
 let mf,phase='RESOLVE';
 const counts={forwarded:0,denied:0,globalDenied:0};
 try{
  const wr=require.resolve('wrangler'),wrRequire=createRequire(wr);
  const {Miniflare,convertV4MiniflareOptions,Response:LocalResponse}=wrRequire('miniflare');
  const esbuild=wrRequire('esbuild'),edge=require.resolve('react-dom/server.edge');
  const config=JSON.parse(readFileSync(join(root,'apps/web/dist/server/wrangler.json'),'utf8'));
  const fixed='http://127.0.0.1:3135/read',Resp=LocalResponse??Response;
  const nativeRoute=(s,interactive)=>{
   s=s.replace('@/ci/tpw-interactive-view','../tpw-interactive-view');
   s='import {env as nativeEnv} from "cloudflare:workers";\n'+(interactive?'import {renderInteractiveDocument} from "../tpw-interactive-document";\n':'import {renderSignedDocument} from "../tpw-signed-document";\n')+s;
   s=replace(s,'__TPW_CI_SECRET__',token);
   const transport='r=await fetch(bridge,{headers:{Authorization:"Bearer "+secret,Accept:"application/json","Cache-Control":"no-store"'+(interactive?',"X-TPW-CI-View":key':'')+'},cache:"no-store",redirect:"error",signal:AbortSignal.timeout(5000)})';
   s=replace(s,transport,'r=await (nativeEnv as any).TPW_NATIVE_DTO.fetch(new Request(bridge,{method:"GET",headers:{Authorization:"Bearer "+secret,Accept:"application/json","Cache-Control":"no-store"'+(interactive?',"X-TPW-CI-View":key':'')+'}}))');
   const original=interactive?'return validateRendered(JSON.parse(s),key)':'return validateRendered(JSON.parse(s))';
   const render=interactive?'renderInteractiveDocument(dto,lang,view)':'renderSignedDocument(dto,lang)';
   const schema=interactive?'TPW_SIGNED_INTERACTIVE_V1':'TPW_SIGNED_RENDER_V1';
   const replacement='const raw=JSON.parse(s);if(!keys(raw,["schemaVersion","dto","fault"])||raw.schemaVersion!=="TPW_NATIVE_DTO_V1"||!["none","render","envelope"].includes(raw.fault))throw Error("RENDER_ENVELOPE");const dto=validate(raw.dto);if(raw.fault==="render")throw Error("NATIVE_RENDER_FAULT");const documents={} as Record<Locale,string>;for(const lang of ["tr","en"] as const){documents[lang]='+render+'}if(raw.fault==="envelope")documents.en=documents.tr;return validateRendered({schemaVersion:"'+schema+'",dto,documents'+(interactive?',view:key':'')+'}'+(interactive?',key':'')+')';
   return replace(s,original,replacement);
  };
  phase='TEMPLATE';
  writeFileSync(join(tmp,'signed.ts'),nativeRoute(source,false));
  writeFileSync(join(tmp,'interactive.ts'),nativeRoute(interactiveRoute(source),true));
  writeFileSync(join(tmp,'entry.ts'),`import {GET as signed} from './signed';
import {GET as interactive} from './interactive';
export default {async fetch(request:Request){
 const u=new URL(request.url),m=/^\\/(tpw-ci-signed|tpw-ci-interactive)\\/([^/]+)$/.exec(u.pathname);
 if(request.method!=='GET'||!m)return new Response(null,{status:404,headers:{'Cache-Control':'no-store'}});
 return (m[1]==='tpw-ci-signed'?signed:interactive)(request,{params:Promise.resolve({locale:m[2]})});
}};`);
  phase='BUNDLE';
  const result=await esbuild.build({entryPoints:[join(tmp,'entry.ts')],outfile:join(tmp,'worker.mjs'),bundle:true,platform:'browser',format:'esm',target:'es2022',jsx:'automatic',conditions:['workerd','worker','browser'],define:{'process.env.NODE_ENV':'"production"'},external:['cloudflare:workers'],metafile:true,logLevel:'silent',plugins:[{name:'explicit-react-edge',setup(build){build.onResolve({filter:/^react-dom\/server$/},()=>({path:edge}))}}]});
  const inputs=Object.keys(result.metafile.inputs);
  assert.ok(inputs.some(x=>/react-dom-server[^/]*edge/.test(x)),'EDGE_REACT_NOT_BUNDLED');
  assert.ok(!inputs.some(x=>/react-dom-server[^/]*node/.test(x)),'NODE_REACT_BUNDLED');
  const bundle=readFileSync(join(tmp,'worker.mjs'));
  const dtoOnly=async req=>{
   const got=Buffer.from(req.headers.get('authorization')||''),want=Buffer.from('Bearer '+token);
   if(req.method!=='GET'||req.url!==fixed||got.length!==want.length||!timingSafeEqual(got,want)){counts.denied++;return new Resp(null,{status:403,headers:{'Cache-Control':'no-store'}})}
   counts.forwarded++;
   try{const data=await fixture.readNative(req.headers.get("x-tpw-ci-view"));assert.deepEqual(Object.keys(data).sort(),['dto','fault','schemaVersion']);const body=JSON.stringify(data);if(Buffer.byteLength(body)>2000000)throw Error('DTO_LIMIT');return new Resp(body,{headers:{'Cache-Control':'private, no-store','Content-Type':'application/json; charset=utf-8'}})}catch{return new Resp(null,{status:503,headers:{'Cache-Control':'no-store'}})}
  };
  phase='WORKERD_BOOT';
  mf=new Miniflare(convertV4MiniflareOptions({host:'127.0.0.1',port:3117,cf:false,workers:[{name:'tpw-native-ci-only',modulesRoot:tmp,modules:[{type:'ESModule',path:join(tmp,'worker.mjs')}],compatibilityDate:config.compatibility_date,compatibilityFlags:config.compatibility_flags??[],serviceBindings:{TPW_NATIVE_DTO:dtoOnly},outboundService:async()=>{counts.globalDenied++;return new Resp(null,{status:403})}}]}));
  const ready=await mf.ready,base=ready.origin;assert.equal(base,'http://127.0.0.1:3117');
  phase='DTO_BINDING';
  const bindings=await mf.getBindings();const before=fixture.reads();
  for(const request of [new Request(fixed),new Request(fixed+'?x=1',{headers:{Authorization:'Bearer '+token}}),new Request(fixed,{method:'POST',headers:{Authorization:'Bearer '+token}}),new Request('https://example.invalid/read',{headers:{Authorization:'Bearer '+token}})]){
   const response=await bindings.TPW_NATIVE_DTO.fetch(request);assert.equal(response.status,403);assert.equal((await response.arrayBuffer()).byteLength,0);
  }
  assert.equal(fixture.reads(),before);assert.equal(counts.denied,4);
  phase='NATIVE_RENDER';
  const res=await fetch(base+'/tpw-ci-signed/tr',{signal:AbortSignal.timeout(10000)});assert.equal(res.status,200,'NATIVE_RENDER_HTTP');const html=await res.text();assert.match(html,/data-renderer="react-static-ssr"/);assert.match(html,/data-generation="2"/);assert.equal(fixture.reads(),before+1);
  mkdirSync(dir,{recursive:true});
  writeFileSync(join(dir,'native-boundary.json'),JSON.stringify({head:sha,renderer:'NATIVE_WORKERD_REACT_EDGE',host:'VERIFIED_DTO_ONLY_NO_HTML',bundleBytes:bundle.length,edgeBundled:true,nodeRendererBundled:false,hydration:'NOT_RUN',receiverLastByte:'NOT_VERIFIED',release:'HARD_NO_GO'},null,2)+'\n');
  console.log('PASS TUR52 native workerd first static render; host DTO only; edge bundle bytes='+bundle.length);
  return {base,counts,close:async()=>{try{await mf.dispose();await assert.rejects(fetch(base+'/tpw-ci-signed/tr',{signal:AbortSignal.timeout(3000)}))}finally{rmSync(tmp,{recursive:true,force:true})}}};
 }catch(e){console.error('TUR52_NATIVE_FAIL_STAGE '+phase);try{await mf?.dispose()}finally{rmSync(tmp,{recursive:true,force:true})}throw Error('TUR52_NATIVE_'+phase,{cause:undefined})}
}
