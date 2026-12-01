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
import {openBarrier} from './tur79-barrier-pg.mjs';
import {startSigner} from './tur81-ack-signer.mjs';
import {exerciseTrust} from './tur81-ack-trust.mjs';
import {canonicalBytes,canonicalHash} from '../src/canonical.mjs';
import {sign} from 'node:crypto';
import {CHUNK} from './tur79-barrier-handler.mjs';
const root=fileURLToPath(new URL('../../../',import.meta.url)),ci=fileURLToPath(new URL('./',import.meta.url)),out=process.argv[2];
assert.equal(process.env.CI,'true');assert.equal(process.env.TUR65_DISPOSABLE_PG16,'1');assert.ok(out);
const head=spawnSync('git',['rev-parse','HEAD'],{cwd:root,encoding:'utf8'}).stdout.trim();assert.match(head,/^[0-9a-f]{40}$/);assert.equal(head,process.env.TOPWHIZ_EXPECTED_HEAD);
const req=createRequire(new URL('../../../apps/web/package.json',import.meta.url)),wr=createRequire(req.resolve('wrangler'));
const {Miniflare,convertV4MiniflareOptions,Response:LocalResponse}=wr('miniflare'),Resp=LocalResponse??Response,esbuild=wr('esbuild');
const cfg=JSON.parse(readFileSync(join(root,'apps/web/dist/server/wrangler.json'),'utf8'));
const dir=mkdtempSync(join(root,'apps/web/ci/.tpw-receiver-')),route=join(root,'apps/web/app/tpw-ci-barrier');
const token=randomBytes(32).toString('hex'),evidence=[],modes=['drain','buffer','disconnect'];
const pin=k=>k.publicKey.export({type:'spki',format:'der'}).subarray(-32).toString('base64url');
const deadline=async(p,ms,label)=>{let timer;try{return await Promise.race([p,new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error(label)),ms)})])}finally{clearTimeout(timer)}};
const deferred=()=>{let resolve;const promise=new Promise(r=>{resolve=r});return {promise,resolve}};
const events=new Map();let seq=0;
function mark(c,type,extra={}){const e={seq:++seq,monotonicNs:process.hrtime.bigint().toString(),type,...extra};c.events.push(e);return e}
let ledger,ackSigner;const receipts=[],key=generateKeyPairSync('ed25519'),ackEvidence=[],trustEvidence=[];
const receiverAckClaim=async(id,token)=>{
 const message=['TPW_CI_RECEIVER_APP_ACK_V1',id,token,1,randomBytes(32).toString('base64url'),createHash('sha256').update(Buffer.alloc(CHUNK*2,0x54)).digest('hex'),CHUNK*2];
 return {message,signature:await ackSigner.sign(message)};
};
const receipt=async(c,op,ok)=>{const state=await ledger.state(c.id),message=['TPW_CI_BARRIER_RECEIPT_V1',c.id,op,ok,state];const e=mark(c,'ledger-observed',{op,ok,digest:await canonicalHash(message)});receipts.push({seq:e.seq,message,signature:sign(null,canonicalBytes(message),key.privateKey).toString('base64url')});return e.seq};
const ctrl=async request=>{
 try{const u=new URL(request.url),id=u.searchParams.get('case'),stage=u.searchParams.get('stage'),c=events.get(id);
 if(request.method!=='GET'||u.origin!=='https://tpw-receiver.invalid'||!c||[...u.searchParams].length!==2)return new Resp(null,{status:503});
 if(u.pathname==='/gate'&&stage==='tail'){mark(c,'gate-arrived');c.arrived.resolve();await deadline(c.release.promise,15000,'GATE_TIMEOUT');return new Resp(null,{status:204})}
 if(u.pathname!=='/event')return new Resp(null,{status:503});
 if(['admit','check','terminal'].includes(stage)){const ok=await ledger.writer(stage,id,c.token,1,30000);await receipt(c,stage,ok);if(stage==='terminal')c.terminal.resolve(ok);return new Resp(null,{status:ok?204:503})}
 if(!['request-signal-abort','stream-cancel','stream-error'].includes(stage))return new Resp(null,{status:503});mark(c,stage);return new Resp(null,{status:204});
 }catch(e){console.error('TUR79 control',e.message);return new Resp(null,{status:503})}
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
const sleepReady=async url=>{for(let i=0;i<100;i++){try{const res=await fetch(url,{signal:AbortSignal.timeout(1000)});if(res.status===200&&await res.text()==='ready')return}catch{}await sleep(250)}throw Error('BARRIER_RUNTIME_NOT_READY')};
const run=async args=>{const c=spawn('pnpm',args,{cwd:root,stdio:'inherit',env:process.env});await new Promise((resolve,reject)=>{c.once('error',reject);c.once('exit',code=>code===0?resolve():reject(Error('BARRIER_BUILD_'+code)))})};
const stop=async proc=>{if(!proc)return;try{process.kill(-proc.child.pid,'SIGTERM')}catch(e){if(e.code!=='ESRCH')throw e}if(!await Promise.race([proc.done.then(()=>true),sleep(5000).then(()=>false)])){try{process.kill(-proc.child.pid,'SIGKILL')}catch(e){if(e.code!=='ESRCH')throw e}await proc.done}};
let bridge,mf,proc,ownedRoute=false,globalDenied=0;
async function testRuntime(runtime,base){
 const cases=[],id0='sql-'+randomBytes(8).toString('hex');await ledger.init(id0);
 const t=randomBytes(16).toString('hex'),race=await Promise.all([ledger.writer('admit',id0,t,1),ledger.writer2('admit',id0,t,1)]);assert.deepEqual([...race].sort(),[false,true]);const winner=race[0]?ledger.writer:ledger.writer2,loser=race[0]?ledger.writer2:ledger.writer;
 assert.equal(await loser('terminal',id0,t,1),false);assert.equal(await winner('renew',id0,t,1),true);assert.equal(await winner('terminal',id0,t,2),false);
 const early=await receiverAckClaim(id0,t);assert.equal(await ledger.receiverAck(early.message,early.signature),false);
 assert.equal(await ledger.rights('request',id0,'',1),true);assert.equal(await ledger.rights('request',id0,'',1),false);assert.equal(await ledger.rights('drain',id0,'',2),true);assert.equal(await winner('renew',id0,t,1),false);assert.equal(await ledger.rights('complete',id0,'',2),false);
 assert.equal(await winner('terminal',id0,t,1),true);assert.equal(await winner('terminal',id0,t,1),false);assert.equal(await ledger.rights('complete',id0,'',2),true);
 const expireId='expire-'+randomBytes(8).toString('hex');await ledger.init(expireId);assert.equal(await ledger.writer('admit',expireId,t,1,50),true);await sleep(120);assert.equal(await ledger.rights('request',expireId,'',1),true);assert.equal(await ledger.rights('drain',expireId,'',2),true);assert.equal(await ledger.rights('expire',expireId,'',2),true);assert.equal(await ledger.writer('terminal',expireId,t,1),false);assert.equal(await ledger.rights('complete',expireId,'',2),false);assert.equal(await ledger.rights('timeout',expireId,'',2),true);assert.equal((await ledger.state(expireId)).asset.phase,'quarantined');
 const sql={race,complete:(await ledger.state(id0)).asset,expired:await ledger.state(expireId),lateAckDenied:true};
 for(const mode of modes){
  const id=mode+'-'+randomBytes(8).toString('hex');await ledger.init(id);
  const c={id,token:randomBytes(16).toString('hex'),events:[],commitSeq:0,arrived:deferred(),release:deferred(),terminal:deferred()};events.set(id,c);
  const cl=client(base+'/tpw-ci-barrier/'+id,c,mode!=='disconnect');
  const admin=async(op,g=2)=>{const ok=await ledger.rights(op,id,'',g);await receipt(c,op,ok);return ok};
  let result;try{
   await deadline(c.arrived.promise,10000,'TAIL_GATE_NOT_REACHED');await deadline(cl.first,10000,'FIRST_CHUNK_NOT_RECEIVED');
   if(mode==='buffer'){
    // Simulate local terminal after final enqueue while the receiver deliberately pauses.
    c.release.resolve();assert.equal(await deadline(c.terminal.promise,10000,'TERMINAL_NOT_REACHED'),true);
   }
   assert.equal(await admin('request',1),true);const requestSeq=mark(c,'independent-reader-requested').seq;assert.equal(await admin('drain'),true);
   const res=await fetch(base+'/tpw-ci-barrier/'+id,{signal:AbortSignal.timeout(5000)});assert.equal(res.status,503);assert.equal((await res.arrayBuffer()).byteLength,0);
   if(mode==='buffer'){
    assert.equal(await admin('complete'),true);assert.equal((await ledger.state(id)).asset.phase,'effective_local');c.commitSeq=mark(c,'independent-reader-effective-local').seq;
    const claim=await receiverAckClaim(id,c.token),bad=Buffer.from(claim.signature,'base64url');bad[0]^=1;
    assert.equal(await ledger.receiverAck(claim.message,bad.toString('base64url')),false);
    const bytesBeforeClaim=c.events.filter(e=>e.type==='receiver-data').reduce((a,e)=>a+e.bytes,0);
    assert.equal(bytesBeforeClaim,CHUNK);
    assert.equal(await ledger.receiverAck(claim.message,claim.signature),true);
    const event=mark(c,'trusted-ack-before-final-application-read',{observedBytes:bytesBeforeClaim,claimedBytes:CHUNK*2});
    ackEvidence.push({runtime,id,seq:event.seq,message:claim.message,signature:claim.signature,observedBytesAtAck:bytesBeforeClaim,claimedBytes:CHUNK*2,result:'BLOCKED_VALID_ACK_BEFORE_LAST_APPLICATION_BYTE'});
    assert.equal((await ledger.state(id)).acks.length,1);
    console.log('BLOCKED TUR80 '+runtime+' SIGNED_ACK_ACCEPTED_BEFORE_RECEIVER_READ: observed='+bytesBeforeClaim+' claimed='+(CHUNK*2));
    cl.resume();result=await deadline(cl.result,10000,'BUFFER_RECEIVER_TIMEOUT');
    assert.equal(await ledger.receiverAck(claim.message,claim.signature),false);assert.equal(result.bytes,8192);assert.equal(result.postCommitApplicationBytes,4096);console.log('BLOCKED TUR79 '+runtime+' POST_EFFECTIVE_LOCAL_APPLICATION_BYTES=4096');
   }else if(mode==='drain'){
    assert.equal(await admin('complete'),false);c.commitSeq=mark(c,'independent-reader-draining').seq;cl.resume();c.release.resolve();assert.equal(await deadline(c.terminal.promise,10000,'DRAIN_TERMINAL_TIMEOUT'),true);result=await deadline(cl.result,10000,'DRAIN_RECEIVER_TIMEOUT');assert.equal(result.bytes,4096);assert.equal(result.postCommitApplicationBytes,0);assert.equal(await admin('complete'),true);
   }else{
    assert.equal(await admin('complete'),false);cl.abort();result=await deadline(cl.result,5000,'ABORT_TIMEOUT');assert.equal(result.bytes,4096);assert.equal(await admin('timeout'),true);assert.equal(await ledger.writer('terminal',id,c.token,1),false);assert.equal(await admin('complete'),false);const late=await receiverAckClaim(id,c.token);assert.equal(await ledger.receiverAck(late.message,late.signature),false);c.release.resolve();
   }
   assert.equal(result.sha256,createHash('sha256').update(Buffer.alloc(result.bytes,0x54)).digest('hex'));await sleep(250);
   cases.push({mode,id,receiver:result,requestSeq,commitObservedSeq:c.commitSeq,events:c.events,final:await ledger.state(id),newAdmission:{status:503,bytes:0}});console.log('PASS TUR79 measured '+runtime+' '+mode+' '+JSON.stringify({receiver:result,phase:cases.at(-1).final.asset.phase}));
  }finally{c.release.resolve();cl.close()}
 }
 trustEvidence.push(await exerciseTrust(ledger,ackSigner,runtime));
 evidence.push({runtime,pgVersion:ledger.version,identities:ledger.identities,acl:ledger.acl,sql,cases});events.clear();
}
try{
 ackSigner=await startSigner();
 assert.equal(existsSync(route),false);mkdirSync(route);ownedRoute=true;mkdirSync(join(route,'[case]'));
 const common={bundle:true,format:'esm',target:'es2022',logLevel:'silent'};
 await esbuild.build({...common,platform:'node',entryPoints:[join(ci,'tur79-barrier-handler.mjs')],outfile:join(route,'[case]','handler.mjs')});
 writeFileSync(join(route,'[case]','route.ts'),`// @ts-nocheck
import {serveBarrier} from './handler.mjs';
export const dynamic='force-dynamic';
export const runtime='nodejs';
export async function GET(request){
 const pins=JSON.parse(process.env.TPW79_PINS||'{}'),base='http://127.0.0.1:3152',token=process.env.TPW79_TOKEN;
 if(!token)return new Response(null,{status:503});
 const bridge=(service)=>({fetch:async req=>{const u=new URL(req.url);return fetch(base+'/'+service+u.pathname+u.search,{headers:{Authorization:'Bearer '+token},cache:'no-store',redirect:'error'})}});
 return serveBarrier(request,{...pins,TPW_ROOT:bridge('root'),TPW_RECEIVER_CONTROL:bridge('control')});
}
`,{flag:'wx'});
 await esbuild.build({...common,platform:'browser',entryPoints:[join(ci,'tur79-barrier-worker.mjs')],outfile:join(dir,'worker.mjs')});
 await run(['--filter','@topwhiz/web','build']);
 for(const runtime of ['next-production','native-workerd']){
  ledger=await openBarrier(root,ackSigner.pin);const pins={};
  const port=runtime==='next-production'?3150:3151,base='http://127.0.0.1:'+port;
  try{
   if(runtime==='next-production'){
    bridge=http.createServer(async(q,s)=>{
     try{
      if(q.method!=='GET'||q.headers.authorization!=='Bearer '+token){s.writeHead(403);s.end();return}
      const u=new URL(q.url,'http://127.0.0.1:3152');let res;
      if(['/control/gate','/control/event'].includes(u.pathname))res=await ctrl(new Request('https://tpw-receiver.invalid'+u.pathname.slice(8)+u.search));
      else{ s.writeHead(403);s.end();return}
      s.writeHead(res.status,Object.fromEntries(res.headers));s.end(await res.text());
     }catch{s.destroy()}
    });
    await new Promise((resolve,reject)=>{bridge.once('error',reject);bridge.listen(3152,'127.0.0.1',resolve)});
    const child=spawn('pnpm',['--filter','@topwhiz/web','exec','next','start','-H','127.0.0.1','-p',String(port)],{cwd:root,detached:true,stdio:'inherit',env:{...process.env,TPW79_PINS:JSON.stringify(pins),TPW79_TOKEN:token}});
    proc={child,done:new Promise((resolve,reject)=>{child.once('error',reject);child.once('exit',(code,signal)=>resolve({code,signal}))})};
   }else{
    mf=new Miniflare(convertV4MiniflareOptions({host:'127.0.0.1',port,cf:false,workers:[{name:'tpw-barrier-ci-only',compatibilityDate:cfg.compatibility_date,compatibilityFlags:cfg.compatibility_flags??[],modulesRoot:dir,modules:[{type:'ESModule',path:join(dir,'worker.mjs')}],bindings:pins,serviceBindings:{TPW_RECEIVER_CONTROL:ctrl},outboundService:async()=>{globalDenied++;return new Resp(null,{status:403})}}]}));
    assert.equal((await mf.ready).origin,base);
   }
   await sleepReady(base+'/tpw-ci-barrier/health');await testRuntime(runtime,base);
  }finally{
   for(const c of events.values())c.release.resolve();
   try{if(mf){await mf.dispose();mf=null}if(proc){await stop(proc);proc=null}if(bridge){bridge.closeAllConnections();await new Promise(resolve=>bridge.close(resolve));bridge=null}await assert.rejects(fetch(base+'/tpw-ci-barrier/health',{signal:AbortSignal.timeout(1500)}));if(runtime==='next-production')await assert.rejects(fetch('http://127.0.0.1:3152/',{signal:AbortSignal.timeout(1500)}))}finally{await ledger.close();ledger=null}
  }
 }
 assert.equal(evidence.length,2);assert.equal(globalDenied,0);
 assert.equal(ackEvidence.length,2);
 mkdirSync(out,{recursive:true});writeFileSync(join(out,'barrier-boundary.json'),JSON.stringify({head,scope:'CI_ONLY_LOCAL_TERMINAL_DRAIN_NOT_RECEIVER_ACK',runtimes:evidence,receipts,publicPin:pin(key),globalDenied,portsClosed:true,release:'HARD_NO_GO',issue22:'OPEN',receiverLastByte:'BLOCKED',workerCrash:'NOT_RUN',physicalNetwork:'NOT_VERIFIED',realR2:'NOT_RUN',productionIAM:'NOT_VERIFIED'},null,2)+'\n');
 writeFileSync(join(out,'barrier-v2.json'),JSON.stringify({head,scope:'CI_ONLY_SIGNED_ACK_NOT_RECEIVER_LAST_BYTE',receiverAckPublicPin:ackSigner.pin,ackEvidence,localTerminalNotReceiverAck:true,clientSignerMayLie:true,sqlDoesNotVerifySignature:true,productionIAM:'NOT_VERIFIED',release:'HARD_NO_GO',issue22:'OPEN',receiverLastByte:'BLOCKED'},null,2)+'\n');
 assert.equal(trustEvidence.length,2);const signerExit=await ackSigner.close();
 writeFileSync(join(out,'ack-trust-boundary.json'),JSON.stringify({head,scope:'CI_ONLY_PROCESS_ISOLATED_ACK_TRUST',runtimes:trustEvidence,signerExit,release:'HARD_NO_GO',issue22:'OPEN',receiverLastByte:'BLOCKED'},null,2)+'\n');
 console.log('PASS TUR79 bounded local barrier measurement; receiver-last-byte remains BLOCKED');
}finally{try{if(ackSigner)await ackSigner.close()}finally{if(ownedRoute)rmSync(route,{recursive:true,force:true});rmSync(dir,{recursive:true,force:true})}}
