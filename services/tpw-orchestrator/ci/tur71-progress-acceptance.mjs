/** Real local workerd/D1 membership fixture; trusted CI admin seeds fixed root. */
import assert from 'node:assert/strict';
import {generateKeyPairSync,randomBytes,sign,verify} from 'node:crypto';
import {join} from 'node:path';
import {readFileSync} from 'node:fs';
import {openCrashProcess} from './tur73-crash-parent.mjs';
import {canonicalBytes,canonicalHash} from '../src/canonical.mjs';
import {rootStateMessage} from './tur65-root-read.mjs';
import {memberHash,transitionMessage} from './tur69-membership-read.mjs';
import {liveProgress as liveMessage,ZERO,rootPoint} from './tur71-progress-read.mjs';
const pin=k=>k.publicKey.export({type:'spki',format:'der'}).subarray(-32).toString('base64url');
export async function openProgress({ci,tmp,common,baseWorker,esbuild,Miniflare,convertV4MiniflareOptions,Resp,existingPins,issuerPin}){
 const crashMode=process.env.TOPWHIZ_CRASH_PROCESS==='1',crashProcesses=new Map(),lifecycle=[];
 const keys=Array.from({length:5},()=>generateKeyPairSync('ed25519')),pins=keys.map(pin),instances=[],dbs=[],modes=Array(5).fill('normal'),last=[],counts=Array(5).fill(0),evidence=[];
 assert.equal(new Set([...existingPins,...pins]).size,13);
 const pinBindings=Object.fromEntries(pins.map((p,i)=>['TPW_MEMBER_PIN_'+i,p])),bindings={...pinBindings,TPW_CI_PROGRESS_REQUIRED:'1'},services={};
 const url=i=>'http://127.0.0.1:'+(3121+i);let closed=false,initialConfig,oldRows,root;
 const close=async()=>{if(closed)return;closed=true;await Promise.all([...instances.map(x=>x.dispose()),...Array.from(crashProcesses.values(),x=>x.close())]);for(let i=0;i<6;i++)await assert.rejects(fetch(url(i)+'/read',{signal:AbortSignal.timeout(3000)}))};
 const request=async(i,path,body)=>{const res=await fetch(url(i)+path,{...(body===undefined?{}:{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)}),signal:AbortSignal.timeout(5000)});const raw=await res.text();return {status:res.status,value:raw?JSON.parse(raw):null}};
 const archive=(id,message,signature)=>{assert.ok(verify(null,canonicalBytes(message),keys[id].publicKey,Buffer.from(signature,'base64url')));evidence.push({id,pin:pins[id],message,signature})};
 const vote=async(i,t)=>{const r=await request(i,'/vote',t);if(r.status===200){assert.equal(r.value.id,i);archive(i,transitionMessage(t,i),r.value.signature)}return r};
 const config=()=>dbs[5].prepare('SELECT * FROM config WHERE singleton=1').first();
 const row=i=>dbs[i].prepare('SELECT * FROM member WHERE singleton=1').first();
 const restore=async(i,r)=>{await dbs[i].prepare('UPDATE member SET epoch=?,lock_hash=?,serial=?,digest=?,fence=?,cert_hash=?,chain=? WHERE singleton=1').bind(r.epoch,r.lock_hash,r.serial,r.digest,r.fence,r.cert_hash,r.chain).run();assert.deepEqual(await row(i),r)};
 const restoreConfig=async r=>{await dbs[5].prepare('UPDATE config SET epoch=?,certificate=?,serial=?,digest=?,fence=?,cert_hash=?,chain=? WHERE singleton=1').bind(r.epoch,r.certificate,r.serial,r.digest,r.fence,r.cert_hash,r.chain).run();assert.deepEqual(await config(),r)};
 try{
  await esbuild.build({...common,entryPoints:[join(ci,'tur71-progress-worker.mjs')],outfile:join(tmp,'membership.mjs')});
  if(crashMode){
   let source=readFileSync(join(ci,'tur71-progress-worker.mjs'),'utf8');
   const insert=(a,b)=>{assert.equal(source.split(a).length,2);source=source.replace(a,()=>b)};
   insert("   const q=await db.prepare('UPDATE member SET epoch=1,lock_hash=?", "   await env.TPW_CRASH_GATE.fetch(new Request('https://tpw-crash.invalid/vote-before'));\n   const q=await db.prepare('UPDATE member SET epoch=1,lock_hash=?");
   insert("   return out(200,{id,signature:await sign(transitionMessage(t,id))});","   await env.TPW_CRASH_GATE.fetch(new Request('https://tpw-crash.invalid/vote-after'));\n   return out(200,{id,signature:await sign(transitionMessage(t,id))});");
   insert("   if(q.meta.changes===1)return out(204);\n   const after=await get();","   if(q.meta.changes===1){await env.TPW_CRASH_GATE.fetch(new Request('https://tpw-crash.invalid/advance-after'));return out(204)}\n   const after=await get();");
   insert("   if(q.meta.changes===1)return out(204);\n   const row=await get();return out(row.epoch===1&&row.cert_hash===ch&&row.serial","   if(q.meta.changes===1){await env.TPW_CRASH_GATE.fetch(new Request('https://tpw-crash.invalid/activate-after'));return out(204)}\n   const row=await get();return out(row.epoch===1&&row.cert_hash===ch&&row.serial");
   await esbuild.build({...common,stdin:{contents:source,resolveDir:ci,sourcefile:'tur73-instrumented-progress-worker.mjs',loader:'js'},outfile:join(tmp,'crash-worker.mjs')});
  }
  for(let i=0;i<6;i++){
   const options={host:'127.0.0.1',port:3121+i,cf:false,workers:[{...baseWorker,name:'tpw-member-'+i,modulesRoot:tmp,modules:[{type:'ESModule',path:join(tmp,'membership.mjs')}],bindings:{...pinBindings,TPW_ROOT_ISSUER_PIN:issuerPin,TPW_MEMBER_ROLE:i===5?'registry':'witness',...(i===5?{}:{TPW_MEMBER_ID:i,TPW_MEMBER_PRIVATE:keys[i].privateKey.export({type:'pkcs8',format:'der'}).toString('base64')})},d1Databases:{TPW_MEMBER_DB:'00000000-0000-0000-0000-00000000018'+i}}]};
   if(crashMode&&[0,5].includes(i)){
    const w=options.workers[0];delete w.outboundService;w.modules=[{type:'ESModule',path:join(tmp,'crash-worker.mjs')}];
    const c=await openCrashProcess({options,persist:join(tmp,'persistent-d1-'+i),id:i});crashProcesses.set(i,c);dbs[i]=c.db;
   }else{
    const mf=new Miniflare(convertV4MiniflareOptions(options));instances[i]=mf;assert.equal((await mf.ready).origin,url(i));const b=await mf.getBindings();assert.equal(b.TPW_DB,undefined);assert.equal(b.TPW_AUTHORITY_DB,undefined);dbs[i]=b.TPW_MEMBER_DB;
   }
   await dbs[i].prepare(i===5?'CREATE TABLE config(singleton INTEGER PRIMARY KEY,epoch INTEGER NOT NULL,certificate TEXT NOT NULL,serial INTEGER NOT NULL,digest TEXT NOT NULL,fence TEXT NOT NULL,cert_hash TEXT NOT NULL,chain TEXT NOT NULL)':'CREATE TABLE member(singleton INTEGER PRIMARY KEY,epoch INTEGER NOT NULL,lock_hash TEXT NOT NULL,serial INTEGER NOT NULL,digest TEXT NOT NULL,fence TEXT NOT NULL,cert_hash TEXT NOT NULL,chain TEXT NOT NULL)').run();
  }
  services.TPW_MEMBERSHIP=async req=>{const u=new URL(req.url);if(req.method!=='GET'||u.origin!=='https://tpw-membership.invalid'||u.pathname!=='/config'||u.search)return new Resp(null,{status:503});const r=await request(5,'/config');return new Resp(JSON.stringify(r.value),{status:r.status,headers:{'Cache-Control':'private, no-store','Content-Type':'application/json'}})};
  for(let i=0;i<5;i++)services['TPW_MEMBER_'+i]=async req=>{
   counts[i]++;try{
    const u=new URL(req.url),nonce=u.searchParams.get('nonce');if(req.method!=='GET'||u.origin!=='https://tpw-member.invalid'||u.pathname!=='/read'||[...u.searchParams].length!==1||!/^[A-Za-z0-9_-]{43}$/.test(nonce||'')||modes[i]==='partition')return new Resp(null,{status:503});
    const r=await request(i,u.pathname+u.search);if(r.status!==200)return new Resp(null,{status:503});let v=r.value;
    if(modes[i]==='replay')v=last[i];
    else if(modes[i]==='revoked-key')v.signature=sign(null,canonicalBytes(liveMessage(v)),keys[1].privateKey).toString('base64url');
    else if(modes[i]==='wrong-pin')v.signature=sign(null,canonicalBytes(liveMessage(v)),keys[(i+1)%5].privateKey).toString('base64url');
    else last[i]=structuredClone(v);
    return new Resp(JSON.stringify(v),{headers:{'Cache-Control':'private, no-store','Content-Type':'application/json'}});
   }catch{return new Resp(null,{status:503})}
  };
  return {bindings,services,counts,pins,evidence,issuerPin,close,vote,row,restore,config,restoreConfig,request,crashMode,lifecycle,crashCycle:async(i,phase,path,body,duringDead)=>{const c=crashProcesses.get(i);assert.ok(c);const entry=await c.cycle(phase,()=>request(i,path,body),()=>i===5?config():row(i),duringDead);lifecycle.push(entry);return entry},mode:(i,m)=>{modes[i]=m},activate:cert=>request(5,'/activate',cert),get oldRows(){return oldRows},get initialConfig(){return initialConfig},get root(){return root},
   capture:async i=>{const r=await request(i,'/read?nonce='+randomBytes(32).toString('base64url'));if(r.status===200)archive(i,liveMessage(r.value),r.value.signature);return r},
   initialize:async r=>{root={serial:Number(r.serial),digest:r.digest,fence:await canonicalHash([rootStateMessage(r.payload),r.proof])};for(let i=0;i<5;i++)await dbs[i].prepare('INSERT INTO member VALUES(1,0,?,?,?,?,?,?)').bind(ZERO,root.serial,root.digest,root.fence,ZERO,'[]').run();await dbs[5].prepare('INSERT INTO config VALUES(1,0,?,?,?,?,?,?)').bind('null',root.serial,root.digest,root.fence,ZERO,'[]').run();oldRows=await Promise.all(keys.map((_,i)=>row(i)));initialConfig=await config()}
  };
 }catch(e){await close();throw e}
}

export async function testProgress({witnesses:w,rootAuthority:p,db,adb,seed,state,init,old,snapshot,restore,advance,checked}){
 const cases=[],pass=n=>{cases.push(n);console.log('PASS TUR71 '+n)},ids=[0,1,2,3,4],active=[0,2,3,4];
 const rows=()=>Promise.all(ids.map(i=>w.row(i)));
 const restoreRows=async rs=>{for(const i of ids)await w.restore(i,rs[i])};
 const arow=()=>adb.prepare('SELECT * FROM checkpoint WHERE singleton=1').first();
 const arestore=async r=>{await adb.prepare('UPDATE checkpoint SET serial=?,generation=?,operation=?,epoch=?,heads_hash=?,generation_signature=? WHERE singleton=1').bind(r.serial,r.generation,r.operation,r.epoch,r.heads_hash,r.generation_signature).run();assert.deepEqual(await arow(),r)};
 const oldRoot=await p.get(),oldAuthority=await arow(),oldWitness=await rows(),oldConfig=await w.config();
 const t={from:0,to:1,oldHash:await memberHash(w.pins,0),newHash:await memberHash(w.pins,1),...w.root,proposal:randomBytes(32).toString('hex')};
 const fork={...t,proposal:randomBytes(32).toString('hex')};
 const requestStatus=async(i,path,b,status)=>assert.equal((await w.request(i,path,b)).status,status);
 const rootRecord=r=>({state:r.payload,proof:r.proof});
 if(w.crashMode){const a=await w.crashCycle(0,'vote-before','/vote',t,()=>checked());assert.equal(a.before.epoch,0);assert.deepEqual(a.before,a.atGate);assert.deepEqual(a.atGate,a.afterRestart);console.log('PASS TUR73 pre-commit-kill-no-lock');const b=await w.crashCycle(0,'vote-after','/vote',t,()=>checked());assert.equal(b.before.epoch,0);assert.equal(b.atGate.epoch,1);assert.equal(b.atGate.lock_hash,await canonicalHash(t));assert.deepEqual(b.atGate,b.afterRestart);assert.equal((await w.vote(0,fork)).status,503);console.log('PASS TUR73 post-commit-pre-sign-kill-lock-survives');}
 const vote0=await w.vote(0,t);assert.equal(vote0.status,200);assert.equal((await w.row(0)).lock_hash,await canonicalHash(t));
 // Discard the successful HTTP response as coordinator ACK loss; no network packet-loss claim.
 const lost=await w.vote(1,t);assert.equal(lost.status,200);assert.equal((await w.row(1)).epoch,1);
 await checked(503);pass('partial-vote-commit-fail-closed');
 const retry=await w.vote(1,t);assert.equal(retry.status,200);assert.deepEqual(retry.value,lost.value);pass('lost-vote-ack-identical-retry');
 assert.equal((await w.vote(1,fork)).status,503);pass('locked-conflicting-vote-denied');
 assert.equal((await w.vote(2,t)).status,200);
 const race=await Promise.all([w.vote(2,t),w.vote(2,fork)]);
 assert.deepEqual(race.map(x=>x.status),[200,503]);pass('concurrent-witness-vote-conflict');
 const v4=await w.vote(4,t);assert.equal(v4.status,200);
 const cert={transition:t,votes:[vote0.value,retry.value,race[0].value,v4.value]},ch=await canonicalHash(cert);
 for(const i of [0,2,4])await requestStatus(i,'/install',cert,204);
 await requestStatus(1,'/install',cert,503);await checked(503);pass('partial-install-fail-closed');
 if(w.crashMode){const a=await w.crashCycle(5,'activate-after','/activate',cert,()=>checked(503));assert.equal(a.before.epoch,0);assert.equal(a.atGate.epoch,1);assert.equal(a.atGate.cert_hash,ch);assert.deepEqual(a.atGate,a.afterRestart);console.log('PASS TUR73 registry-commit-before-response-kill');}
 const ack=await w.activate(cert);assert.equal(ack.status,204);assert.equal((await w.config()).cert_hash,ch);
 assert.equal((await w.activate(cert)).status,204);pass('lost-registry-ack-identical-retry');
 await checked();assert.equal((await w.capture(1)).status,503);pass('activated-certificate-bound-quorum');
 assert.equal((await w.vote(3,t)).status,200);await requestStatus(3,'/install',cert,204);await checked();
 assert.equal((await w.capture(3)).status,200);pass('lagging-member-catchup-same-proposal');
 const alternative={transition:t,votes:[...cert.votes].reverse()};assert.notEqual(await canonicalHash(alternative),ch);
 assert.equal((await w.activate(alternative)).status,503);await requestStatus(0,'/install',alternative,503);pass('different-certificate-hash-denied');
 const rotatedRows=await rows(),rotatedConfig=await w.config();
 // Bind a real device revision change and a real news generation to the same next root.
 const device=await seed.prepareDeviceRevision('tur71_device','6.8',seed.rev);const appended=await device.retry();assert.equal(appended.state,'APPENDED');
 await seed.advance();const nextState=await state();assert.equal(nextState.generation,3);assert.equal(nextState.epoch,0);assert.notEqual(nextState.headsHash,init.headsHash);
 assert.equal((await advance(1,nextState)).meta.changes,1);await checked(503);pass('content-advanced-root-missing');
 const next=await p.make(oldRoot,nextState),bad=await p.make(oldRoot,nextState,p.wrong);assert.equal(await p.publish(oldRoot,bad),false);
 const pgRace=await p.race(oldRoot,next);assert.deepEqual(pgRace.sort(),[false,true]);pass('physical-pg-root-cas');
 await checked(503);pass('root-advanced-membership-missing');
 const chain=[rootRecord(next)],cmd={certificate:cert,chain};
 await requestStatus(0,'/advance',{certificate:cert,chain:[rootRecord(bad)]},503);
 const wrongPred=await p.make({serial:oldRoot.serial,digest:'f'.repeat(64)},nextState);
 await requestStatus(0,'/advance',{certificate:cert,chain:[rootRecord(wrongPred)]},503);pass('wrong-issuer-and-predecessor-denied');
 await requestStatus(1,'/advance',cmd,503);pass('revoked-member-advance-denied');
 if(w.crashMode){const a=await w.crashCycle(0,'advance-after','/advance',cmd,()=>checked(503));assert.equal(a.before.serial,1);assert.equal(a.atGate.serial,2);assert.deepEqual(a.atGate,a.afterRestart);console.log('PASS TUR73 root-advance-commit-before-response-kill');}
 const advanceRace=await Promise.all([w.request(0,'/advance',cmd),w.request(0,'/advance',cmd)]);
 assert.deepEqual(advanceRace.map(x=>x.status),[204,204]);assert.equal((await w.row(0)).serial,2);pass('concurrent-identical-advance-idempotent');
 await requestStatus(5,'/advance',cmd,204);await checked(503);pass('partial-root-quorum-empty503');
 for(const i of [2,4])await requestStatus(i,'/advance',cmd,204);
 const html=await checked();assert.match(html,/data-generation="3"/);assert.ok(html.includes('6.8 inch'));pass('generation-device-root-serial2');
 await requestStatus(3,'/advance',cmd,204);for(const i of active)assert.equal((await w.capture(i)).status,200);
 for(const m of ['partition','replay','wrong-pin','revoked-key']){w.mode(0,m);try{await checked();w.mode(2,m);await checked(503);pass('serial2-one-tolerated-two-denied-'+m)}finally{w.mode(0,'normal');w.mode(2,'normal')}await checked()}
 const s2Rows=await rows(),s2Config=await w.config(),s2Root=await p.get(),s2Authority=await arow(),s2Snapshot=await snapshot(db);
 try{await w.restoreConfig(rotatedConfig);await checked(503);pass('stale-membership-root-pointer-denied')}finally{await w.restoreConfig(s2Config)}await checked();
 const conflicting=await p.make(oldRoot,{...nextState,headsHash:'e'.repeat(64)});
 await requestStatus(0,'/advance',{certificate:cert,chain:[rootRecord(conflicting)]},503);pass('same-serial-root-fork-denied');
 await seed.revoke();const revoked=await state();assert.equal(revoked.epoch,1);assert.equal((await advance(2,revoked)).meta.changes,1);
 const r3=await p.make(s2Root,revoked);assert.equal(await p.publish(s2Root,r3),true);
 const chain3=[...chain,rootRecord(r3)],cmd3={certificate:cert,chain:chain3};
 for(const i of [...active,5])await requestStatus(i,'/advance',cmd3,204);
 for(const i of active){assert.equal((await w.row(i)).serial,3);assert.equal((await w.capture(i)).status,200);await requestStatus(i,'/advance',cmd,503)}
 await requestStatus(5,'/advance',cmd,503);await checked(503);pass('root-serial3-epoch-revocation-and-stale-advance');
 const revokedRows=await rows(),revokedConfig=await w.config(),revokedRoot=await p.get(),revokedAuthority=await arow(),revokedSnapshot=await snapshot(db);
 try{
  await restore(db,s2Snapshot);await arestore(s2Authority);await p.ownerRestore(s2Root);await checked(503);pass('triple-root-rollback-membership-current');
  await w.restoreConfig(s2Config);for(const i of [0,2])await w.restore(i,s2Rows[i]);await checked(503);pass('triple-plus-two-current-member-rollback');
  await w.restore(4,s2Rows[4]);assert.match(await checked(),/data-generation="3"/);console.log('BLOCKED TUR71 SHARED_ADMIN_POST_ROTATION_ROLLBACK_HTTP200');
 }finally{await restore(db,revokedSnapshot);await arestore(revokedAuthority);await p.superRestore(revokedRoot);await w.restoreConfig(revokedConfig);await restoreRows(revokedRows)}
 await checked(503);assert.equal((await w.capture(1)).status,503);pass('revoked-post-rotation-restored');
 assert.equal(cases.length,27);
 return {scope:'CI_ONLY_BOUNDED_POST_ROTATION_ROOT_CHAIN',cases,publicPins:w.pins,rootIssuerPin:w.issuerPin,certificate:cert,certificateHash:ch,rootChain:chain3,signatureEvidence:w.evidence,memberCalls:w.counts,rootSerials:[1,2,3],membershipEpoch:1,oldHeadsHash:init.headsHash,newHeadsHash:nextState.headsHash,oldSnapshotHash:old.hash,currentSnapshotHash:s2Snapshot.hash,revokedSnapshotHash:revokedSnapshot.hash,sharedAdminRollback:'BLOCKED_HTTP200',ackLossScope:'COORDINATOR_DISCARDS_SUCCESSFUL_HTTP_RESPONSE_NOT_PHYSICAL_NETWORK_LOSS',recoveryScope:'SAME_PROPOSAL_SAME_CERTIFICATE_NO_CONFLICT_RECOVERY',consensus:'NOT_IMPLEMENTED',visualState:'BASELINE_BEFORE_PROGRESS_TESTS',...(w.crashMode?{processCrash:{scope:'LINUX_SIGKILL_PROCESS_GROUP_DISPOSABLE_LOCAL_D1',lifecycle:w.lifecycle,physicalPowerLoss:'NOT_RUN',productionCloudflare:'NOT_VERIFIED',networkPacketLoss:'NOT_RUN',commonAdmin:'BLOCKED',cases:4}}:{})};
}
