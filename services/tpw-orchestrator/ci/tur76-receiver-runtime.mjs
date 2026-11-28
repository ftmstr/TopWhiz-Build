/** Local-only real TCP receiver measurements, real PG16 restricted logins and signed fences. */
import assert from 'node:assert/strict';
import http from 'node:http';
import {createRequire} from 'node:module';
import {randomBytes,generateKeyPairSync,createHash} from 'node:crypto';
import {spawn,spawnSync} from 'node:child_process';
import {mkdirSync,mkdtempSync,writeFileSync,readFileSync,rmSync,existsSync} from 'node:fs';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {setTimeout as sleep} from 'node:timers/promises';
import {openRootAuthority} from './tur65-root-pg.mjs';
import {initialState,CHUNK} from './tur76-receiver-handler.mjs';
const root=fileURLToPath(new URL('../../../',import.meta.url)),ci=fileURLToPath(new URL('./',import.meta.url)),out=process.argv[2];
assert.equal(process.env.CI,'true');assert.equal(process.env.TUR65_DISPOSABLE_PG16,'1');assert.ok(out);
const head=spawnSync('git',['rev-parse','HEAD'],{cwd:root,encoding:'utf8'}).stdout.trim();assert.match(head,/^[0-9a-f]{40}$/);assert.equal(head,process.env.TOPWHIZ_EXPECTED_HEAD);
const req=createRequire(new URL('../../../apps/web/package.json',import.meta.url)),wr=createRequire(req.resolve('wrangler'));
const {Miniflare,convertV4MiniflareOptions,Response:LocalResponse}=wr('miniflare'),Resp=LocalResponse??Response,esbuild=wr('esbuild');
const cfg=JSON.parse(readFileSync(join(root,'apps/web/dist/server/wrangler.json'),'utf8'));
const dir=mkdtempSync(join(root,'apps/web/ci/.tpw-receiver-')),route=join(root,'apps/web/app/tpw-ci-receiver');
const token=randomBytes(32).toString('hex'),evidence=[],modes=['before','after','tail-before','tail-after','abort-before','abort-tail'];
const pin=k=>k.publicKey.export({type:'spki',format:'der'}).subarray(-32).toString('base64url');
const deadline=async(p,ms,label)=>{let timer;try{return await Promise.race([p,new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error(label)),ms)})])}finally{clearTimeout(timer)}};
const deferred=()=>{let resolve;const promise=new Promise(r=>{resolve=r});return {promise,resolve}};
const events=new Map();let seq=0;
function mark(c,type,extra={}){const e={seq:++seq,monotonicNs:process.hrtime.bigint().toString(),type,...extra};c.events.push(e);return e}
const ctrl=async request=>{
 try{
  const u=new URL(request.url),id=u.searchParams.get('case'),stage=u.searchParams.get('stage'),c=events.get(id);
  if(request.method!=='GET'||u.origin!=='https://tpw-receiver.invalid'||!c||[...u.searchParams].length!==2||!['/gate','/event'].includes(u.pathname))return new Resp(null,{status:503});
  if(u.pathname==='/event'){if(!['request-signal-abort','verified-fence','pull','first-enqueue','stream-close','stream-error','stream-cancel','request-denied'].includes(stage))return new Resp(null,{status:503});mark(c,stage);return new Resp(null,{status:204})}
  if(stage!==c.gateStage)return new Resp(null,{status:503});
  mark(c,'gate-arrived',{stage});c.arrived.resolve();await deadline(c.release.promise,15000,'GATE_RELEASE_TIMEOUT');return new Resp(null,{status:204});
 }catch{return new Resp(null,{status:503})}
};
function client(url,c,pause){
 const first=deferred(),complete=deferred(),hash=createHash('sha256');let response,done=false,status=null,bytes=0,post=0,peer=null,paused=false;
 const finish=terminal=>{if(done)return;done=true;mark(c,'receiver-terminal',{terminal,bytes,post});complete.resolve({status,bytes,postCommitApplicationBytes:post,sha256:hash.digest('hex'),terminal,peer,applicationReadPaused:paused})};
 const request=http.get(url,{agent:false,headers:{'Accept-Encoding':'identity'}},res=>{
  response=res;status=res.statusCode;mark(c,'receiver-headers',{status});
  res.on('data',chunk=>{if(done)return;bytes+=chunk.length;hash.update(chunk);if(c.commitSeq)post+=chunk.length;mark(c,'receiver-data',{bytes:chunk.length,total:bytes,afterObservedCommit:!!c.commitSeq});if(bytes>=CHUNK){if(pause&&!paused){paused=true;res.pause();mark(c,'receiver-pause')}first.resolve()}});
  res.on('end',()=>finish('end'));res.on('aborted',()=>finish('aborted'));res.on('error',e=>finish(e.code||'response-error'));res.on('close',()=>finish(res.complete?'close-complete':'close-incomplete'));
 });
 request.on('socket',socket=>{socket.once('connect',()=>{peer={localPort:socket.localPort,remotePort:socket.remotePort,remoteAddress:socket.remoteAddress};mark(c,'tcp-connected',peer)})});
 request.on('error',e=>finish(e.code||'request-error'));
 return {first:first.promise,result:complete.promise,resume:()=>{response?.resume();mark(c,'receiver-resume')},abort:()=>{mark(c,'receiver-socket-destroy');request.destroy();response?.destroy()},close:()=>{if(!done){request.destroy();response?.destroy()}}};
}
const sleepReady=async url=>{for(let i=0;i<100;i++){try{const res=await fetch(url,{signal:AbortSignal.timeout(1000)});if(res.status===200&&await res.text()==='ready')return}catch{}await sleep(250)}throw Error('RECEIVER_RUNTIME_NOT_READY')};
const run=async args=>{const c=spawn('pnpm',args,{cwd:root,stdio:'inherit',env:process.env});await new Promise((resolve,reject)=>{c.once('error',reject);c.once('exit',code=>code===0?resolve():reject(Error('RECEIVER_BUILD_'+code)))})};
const stop=async proc=>{if(!proc)return;try{process.kill(-proc.child.pid,'SIGTERM')}catch(e){if(e.code!=='ESRCH')throw e}if(!await Promise.race([proc.done.then(()=>true),sleep(5000).then(()=>false)])){try{process.kill(-proc.child.pid,'SIGKILL')}catch(e){if(e.code!=='ESRCH')throw e}await proc.done}};
let runtimeRoot,bridge,mf,proc,ownedRoute=false,globalDenied=0;
const pinNames=['TPW_CHECKPOINT_PUBLIC_KEY','TPW_SYNC_AUTHORITY_PUBLIC_KEY','TPW_SYNC_CI_PUBLIC_KEY','TPW_EDITOR_PUBLIC_KEY','TPW_LICENSE_PUBLIC_KEY','TPW_REVOCATION_PUBLIC_KEY'];
const rootRead=async request=>{
 const res=await runtimeRoot.p.forward(request),body=await res.text();
 if(res.status===200){const envelope=JSON.parse(body);runtimeRoot.signatures.push(envelope)}
 return new Resp(body||null,{status:res.status,headers:res.headers});
};
async function testRuntime(runtime,base,p,pins){
 let row;const cases=[],signatures=runtimeRoot.signatures;
 for(let i=0;i<modes.length;i++){
  const mode=modes[i],serial=2*i+1,id=mode+'-'+serial;
  const state=await initialState(serial);
  if(i===0){await p.initialize(state);row=await p.get()}else{const next=await p.make(row,state);assert.equal(await p.publish(row,next),true);row=await p.get()}
  assert.equal(Number(row.serial),serial);assert.equal(row.payload.epoch,state.epoch);
  const c={id,events:[],commitSeq:0,gateStage:mode==='before'||mode==='abort-before'?'before-check':mode==='after'?'after-check':mode==='tail-after'?'after-tail-check':'before-tail-check',arrived:deferred(),release:deferred()};
  events.set(id,c);
  const tail=mode.startsWith('tail-')||mode==='abort-tail',abort=mode.startsWith('abort-'),cl=client(base+'/tpw-ci-receiver/'+id,c,tail&&!abort);
  let result,denial,revoked;
  try{
   await deadline(c.arrived.promise,10000,'GATE_NOT_REACHED_'+id);
   if(tail)await deadline(cl.first,10000,'FIRST_CHUNK_NOT_READ_'+id);
   if(abort){cl.abort();result=await deadline(cl.result,5000,'ABORT_NOT_OBSERVED_'+id);await sleep(250)}
   const next=await p.make(row,{...state,epoch:state.epoch+1});assert.equal(await p.publish(row,next),true);
   // publish() is a real autocommit SQL CAS; verify from independent reader login.
   row=await p.get();assert.equal(row.digest,next.digest);assert.equal(row.payload.epoch,state.epoch+1);
   revoked={serial:Number(row.serial),generation:row.payload.generation,epoch:row.payload.epoch,digest:row.digest};
   c.commitSeq=mark(c,'independent-reader-observed-commit',revoked).seq;
   if(tail&&!abort)cl.resume();
   c.release.resolve();if(!result)result=await deadline(cl.result,10000,'RECEIVER_NOT_TERMINAL_'+id);
   const res=await fetch(base+'/tpw-ci-receiver/'+id,{signal:AbortSignal.timeout(5000)});denial={status:res.status,bytes:(await res.arrayBuffer()).byteLength};
   assert.deepEqual(denial,{status:503,bytes:0});
   assert.ok(result.peer&&result.peer.remoteAddress==='127.0.0.1');
   const want=mode==='after'?CHUNK*2:mode==='tail-after'?CHUNK:0;
   assert.equal(result.postCommitApplicationBytes,want);
   const expected=mode==='after'||mode==='tail-after'?CHUNK*2:tail?CHUNK:0;
   assert.equal(result.bytes,expected);assert.equal(result.sha256,createHash('sha256').update(Buffer.alloc(expected,0x54)).digest('hex'));
   if(mode==='before')assert.equal(result.status,503);
   if(mode==='after'||mode==='tail-after'){assert.equal(result.status,200);assert.equal(result.terminal,'end');console.log('BLOCKED TUR76 '+runtime+' '+mode+' POST_COMMIT_APPLICATION_BYTES='+want)}
   if(tail&&!abort)assert.equal(result.applicationReadPaused,true);
   await sleep(250);
   const observations={requestSignalAbort:c.events.some(e=>e.type==='request-signal-abort'),streamCancel:c.events.some(e=>e.type==='stream-cancel'),streamError:c.events.some(e=>e.type==='stream-error'),pullCalls:c.events.filter(e=>e.type==='pull').length};
   cases.push({id,mode,initialSerial:serial,revoked,receiver:result,newAdmission:denial,commitObservedSeq:c.commitSeq,events:c.events,observations,result:want?'BLOCKED_POST_COMMIT_APPLICATION_BYTES':'BOUNDED_CASE_PASS'});
   console.log('PASS TUR76 measured '+runtime+' '+mode+' '+JSON.stringify({receiver:result,observations,newAdmission:denial}));
  }finally{c.release.resolve();cl.close()}
 }
 const item={runtime,scope:'CI_ONLY_REAL_LOOPBACK_HTTP_SYNTHETIC_BYTES',pgVersion:p.version,acl:p.acl,publicPins:pins,rootCounts:p.counts,cases,signatures};evidence.push(item);events.clear();
}
try{
 assert.equal(existsSync(route),false);mkdirSync(route);ownedRoute=true;mkdirSync(join(route,'[case]'));
 const common={bundle:true,format:'esm',target:'es2022',logLevel:'silent'};
 await esbuild.build({...common,platform:'node',entryPoints:[join(ci,'tur76-receiver-handler.mjs')],outfile:join(route,'[case]','handler.mjs')});
 writeFileSync(join(route,'[case]','route.ts'),`// @ts-nocheck
import {serveReceiver} from './handler.mjs';
export const dynamic='force-dynamic';
export const runtime='nodejs';
export async function GET(request){
 const pins=JSON.parse(process.env.TPW76_PINS||'{}'),base='http://127.0.0.1:3142',token=process.env.TPW76_TOKEN;
 if(!token)return new Response(null,{status:503});
 const bridge=(service)=>({fetch:async req=>{const u=new URL(req.url);return fetch(base+'/'+service+u.pathname+u.search,{headers:{Authorization:'Bearer '+token},cache:'no-store',redirect:'error'})}});
 return serveReceiver(request,{...pins,TPW_ROOT:bridge('root'),TPW_RECEIVER_CONTROL:bridge('control')});
}
`,{flag:'wx'});
 await esbuild.build({...common,platform:'browser',entryPoints:[join(ci,'tur76-receiver-worker.mjs')],outfile:join(dir,'worker.mjs')});
 await run(['--filter','@topwhiz/web','build']);
 for(const runtime of ['next-production','native-workerd']){
  const existing=pinNames.map(()=>pin(generateKeyPairSync('ed25519')));
  const p=await openRootAuthority({root,Resp,existingPins:existing});
  const pins={...Object.fromEntries(pinNames.map((n,i)=>[n,existing[i]])),...p.bindings};runtimeRoot={p,signatures:[]};
  const port=runtime==='next-production'?3140:3141,base='http://127.0.0.1:'+port;
  try{
   if(runtime==='next-production'){
    bridge=http.createServer(async(q,s)=>{
     try{
      if(q.method!=='GET'||q.headers.authorization!=='Bearer '+token){s.writeHead(403);s.end();return}
      const u=new URL(q.url,'http://127.0.0.1:3142');let res;
      if(u.pathname==='/root/checkpoint')res=await rootRead(new Request('https://tpw-root.invalid/checkpoint'+u.search));
      else if(['/control/gate','/control/event'].includes(u.pathname))res=await ctrl(new Request('https://tpw-receiver.invalid'+u.pathname.slice(8)+u.search));
      else{ s.writeHead(403);s.end();return}
      s.writeHead(res.status,Object.fromEntries(res.headers));s.end(await res.text());
     }catch{s.destroy()}
    });
    await new Promise((resolve,reject)=>{bridge.once('error',reject);bridge.listen(3142,'127.0.0.1',resolve)});
    const child=spawn('pnpm',['--filter','@topwhiz/web','exec','next','start','-H','127.0.0.1','-p',String(port)],{cwd:root,detached:true,stdio:'inherit',env:{...process.env,TPW76_PINS:JSON.stringify(pins),TPW76_TOKEN:token}});
    proc={child,done:new Promise((resolve,reject)=>{child.once('error',reject);child.once('exit',(code,signal)=>resolve({code,signal}))})};
   }else{
    mf=new Miniflare(convertV4MiniflareOptions({host:'127.0.0.1',port,cf:false,workers:[{name:'tpw-receiver-ci-only',compatibilityDate:cfg.compatibility_date,compatibilityFlags:cfg.compatibility_flags??[],modulesRoot:dir,modules:[{type:'ESModule',path:join(dir,'worker.mjs')}],bindings:pins,serviceBindings:{TPW_ROOT:rootRead,TPW_RECEIVER_CONTROL:ctrl},outboundService:async()=>{globalDenied++;return new Resp(null,{status:403})}}]}));
    assert.equal((await mf.ready).origin,base);
   }
   await sleepReady(base+'/tpw-ci-receiver/health');await testRuntime(runtime,base,p,pins);
  }finally{
   for(const c of events.values())c.release.resolve();
   try{if(mf){await mf.dispose();mf=null}if(proc){await stop(proc);proc=null}if(bridge){bridge.closeAllConnections();await new Promise(resolve=>bridge.close(resolve));bridge=null}await assert.rejects(fetch(base+'/tpw-ci-receiver/health',{signal:AbortSignal.timeout(1500)}));if(runtime==='next-production')await assert.rejects(fetch('http://127.0.0.1:3142/',{signal:AbortSignal.timeout(1500)}))}finally{await p.close();runtimeRoot=null}
  }
 }
 assert.equal(evidence.length,2);assert.equal(globalDenied,0);
 mkdirSync(out,{recursive:true});writeFileSync(join(out,'receiver-boundary.json'),JSON.stringify({head,scope:'CI_ONLY_SYNTHETIC_MEDIA_REAL_TCP_RECEIVER',runtimes:evidence,globalDenied,portsClosed:true,release:'HARD_NO_GO',issue22:'OPEN',receiverLastByte:'BLOCKED_OBSERVED_POST_COMMIT_APPLICATION_BYTES',transportBoundary:'APPLICATION_DATA_CALLBACK_AFTER_OBSERVED_PG_COMMIT_NOT_TCP_PACKET_ARRIVAL_OR_ACK',requestSignal:'OBSERVATION_ONLY',backpressure:'APPLICATION_READ_PAUSE_NOT_KERNEL_BUFFER_PROOF',productionIAM:'NOT_VERIFIED',realR2:'NOT_RUN',realCDN:'NOT_RUN',liveNetwork:'NOT_VERIFIED'},null,2)+'\n');
 console.log('PASS TUR76 physical local HTTP measurement completed; receiver-last-byte remains BLOCKED');
}finally{if(ownedRoute)rmSync(route,{recursive:true,force:true});rmSync(dir,{recursive:true,force:true})}
