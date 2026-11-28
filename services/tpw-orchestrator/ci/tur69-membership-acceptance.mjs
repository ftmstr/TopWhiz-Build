/** Real local workerd/D1 membership fixture; trusted CI admin seeds fixed root. */
import assert from 'node:assert/strict';
import {generateKeyPairSync,randomBytes,sign,verify} from 'node:crypto';
import {join} from 'node:path';
import {canonicalBytes,canonicalHash} from '../src/canonical.mjs';
import {rootStateMessage} from './tur65-root-read.mjs';
import {memberHash,transitionMessage,liveMessage} from './tur69-membership-read.mjs';
const pin=k=>k.publicKey.export({type:'spki',format:'der'}).subarray(-32).toString('base64url');
export async function openMembership({ci,tmp,common,baseWorker,esbuild,Miniflare,convertV4MiniflareOptions,Resp,existingPins}){
 const keys=Array.from({length:5},()=>generateKeyPairSync('ed25519')),pins=keys.map(pin),instances=[],dbs=[],modes=Array(5).fill('normal'),last=[],counts=Array(5).fill(0),evidence=[];
 assert.equal(new Set([...existingPins,...pins]).size,13);
 const pinBindings=Object.fromEntries(pins.map((p,i)=>['TPW_MEMBER_PIN_'+i,p])),bindings={...pinBindings,TPW_CI_MEMBERSHIP_REQUIRED:'1'},services={};
 const url=i=>'http://127.0.0.1:'+(3121+i);let closed=false,initialConfig,oldRows,root;
 const close=async()=>{if(closed)return;closed=true;await Promise.all(instances.map(x=>x.dispose()));for(let i=0;i<instances.length;i++)await assert.rejects(fetch(url(i)+'/read',{signal:AbortSignal.timeout(3000)}))};
 const request=async(i,path,body)=>{const res=await fetch(url(i)+path,{...(body===undefined?{}:{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)}),signal:AbortSignal.timeout(5000)});const raw=await res.text();return {status:res.status,value:raw?JSON.parse(raw):null}};
 const archive=(id,message,signature)=>{assert.ok(verify(null,canonicalBytes(message),keys[id].publicKey,Buffer.from(signature,'base64url')));evidence.push({id,pin:pins[id],message,signature})};
 const vote=async(i,t)=>{const r=await request(i,'/vote',t);if(r.status===200){assert.equal(r.value.id,i);archive(i,transitionMessage(t,i),r.value.signature)}return r};
 const config=()=>dbs[5].prepare('SELECT * FROM config WHERE singleton=1').first();
 const row=i=>dbs[i].prepare('SELECT * FROM member WHERE singleton=1').first();
 const restore=async(i,r)=>{await dbs[i].prepare('UPDATE member SET epoch=?,lock_hash=?,serial=?,digest=?,fence=? WHERE singleton=1').bind(r.epoch,r.lock_hash,r.serial,r.digest,r.fence).run();assert.deepEqual(await row(i),r)};
 const restoreConfig=async r=>{await dbs[5].prepare('UPDATE config SET epoch=?,certificate=?,serial=?,digest=?,fence=? WHERE singleton=1').bind(r.epoch,r.certificate,r.serial,r.digest,r.fence).run();assert.deepEqual(await config(),r)};
 try{
  await esbuild.build({...common,entryPoints:[join(ci,'tur69-membership-worker.mjs')],outfile:join(tmp,'membership.mjs')});
  for(let i=0;i<6;i++){
   const mf=new Miniflare(convertV4MiniflareOptions({host:'127.0.0.1',port:3121+i,cf:false,workers:[{...baseWorker,name:'tpw-member-'+i,modulesRoot:tmp,modules:[{type:'ESModule',path:join(tmp,'membership.mjs')}],bindings:{...pinBindings,TPW_MEMBER_ROLE:i===5?'registry':'witness',...(i===5?{}:{TPW_MEMBER_ID:i,TPW_MEMBER_PRIVATE:keys[i].privateKey.export({type:'pkcs8',format:'der'}).toString('base64')})},d1Databases:{TPW_MEMBER_DB:'00000000-0000-0000-0000-00000000018'+i}}]}));
   instances.push(mf);assert.equal((await mf.ready).origin,url(i));const b=await mf.getBindings();assert.equal(b.TPW_DB,undefined);assert.equal(b.TPW_AUTHORITY_DB,undefined);dbs.push(b.TPW_MEMBER_DB);
   await dbs[i].prepare(i===5?'CREATE TABLE config(singleton INTEGER PRIMARY KEY,epoch INTEGER NOT NULL,certificate TEXT NOT NULL,serial INTEGER NOT NULL,digest TEXT NOT NULL,fence TEXT NOT NULL)':'CREATE TABLE member(singleton INTEGER PRIMARY KEY,epoch INTEGER NOT NULL,lock_hash TEXT NOT NULL,serial INTEGER NOT NULL,digest TEXT NOT NULL,fence TEXT NOT NULL)').run();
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
  return {bindings,services,counts,pins,evidence,close,vote,row,restore,config,restoreConfig,mode:(i,m)=>{modes[i]=m},activate:cert=>request(5,'/activate',cert),get oldRows(){return oldRows},get initialConfig(){return initialConfig},get root(){return root},
   capture:async i=>{const r=await request(i,'/read?nonce='+randomBytes(32).toString('base64url'));if(r.status===200)archive(i,liveMessage(r.value),r.value.signature);return r},
   initialize:async r=>{root={serial:Number(r.serial),digest:r.digest,fence:await canonicalHash([rootStateMessage(r.payload),r.proof])};for(let i=0;i<5;i++)await dbs[i].prepare('INSERT INTO member VALUES(1,0,?,?,?,?)').bind('0'.repeat(64),root.serial,root.digest,root.fence).run();await dbs[5].prepare('INSERT INTO config VALUES(1,0,?,?,?,?)').bind('null',root.serial,root.digest,root.fence).run();oldRows=await Promise.all(keys.map((_,i)=>row(i)));initialConfig=await config()}
  };
 }catch(e){await close();throw e}
}
export async function testMembership({witnesses:w,checked}){
 const cases=[],pass=n=>{cases.push(n);console.log('PASS TUR69 '+n)},ids=[0,1,2,3,4];
 const t={from:0,to:1,oldHash:await memberHash(w.pins,0),newHash:await memberHash(w.pins,1),...w.root,proposal:randomBytes(32).toString('hex')};
 const fork={...t,proposal:randomBytes(32).toString('hex')};
 assert.equal((await w.capture(4)).status,503);assert.equal((await w.capture(1)).status,200);pass('genesis-membership');
 const race=await Promise.all([w.vote(0,t),w.vote(0,fork)]);assert.deepEqual(race.map(x=>x.status).sort(),[200,503]);pass('concurrent-witness-transition-cas');
 await w.restore(0,w.oldRows[0]); // explicit test admin reset after isolated CAS race
 const votes=[];for(const i of [0,1,2,4]){const v=await w.vote(i,t);assert.equal(v.status,200);votes.push(v.value)}
 assert.equal((await w.vote(0,fork)).status,503);pass('same-epoch-conflicting-transition-denied');
 await checked(503);pass('partial-transition-fail-closed');
 const cert={transition:t,votes};const short={transition:t,votes:votes.filter(x=>x.id!==4)};
 assert.equal((await w.activate(short)).status,503);pass('old-quorum-without-new-quorum-denied');
 assert.equal((await w.activate({transition:t,votes:[votes[0],votes[0],...votes.slice(1)]})).status,503);pass('duplicate-joint-vote-denied');
 assert.equal((await w.activate({transition:fork,votes})).status,503);pass('fork-certificate-denied');
 const bad=structuredClone(cert);bad.votes[0].signature=bad.votes[1].signature;assert.equal((await w.activate(bad)).status,503);pass('wrong-joint-pin-denied');
 const cas=await Promise.all([w.activate(cert),w.activate(cert)]);assert.deepEqual(cas.map(x=>x.status).sort(),[204,503]);pass('concurrent-registry-cas');
 await checked();assert.equal((await w.capture(1)).status,503);assert.equal((await w.capture(4)).status,200);pass('joint-rotation-revoked-key-excluded');
 const d=await w.vote(3,t);assert.equal(d.status,200);await checked();pass('four-current-members');
 assert.equal((await w.activate(cert)).status,503);pass('certificate-replay-denied');
 for(const m of ['partition','replay','wrong-pin','revoked-key']){w.mode(0,m);try{await checked();w.mode(2,m);await checked(503);pass('one-tolerated-two-denied-'+m)}finally{w.mode(0,'normal');w.mode(2,'normal')}await checked()}
 const current=await Promise.all(ids.map(i=>w.row(i))),currentConfig=await w.config();
 try{await w.restoreConfig(w.initialConfig);await checked(503);pass('stale-registry-empty503');await w.restore(0,w.oldRows[0]);await w.restore(1,w.oldRows[1]);await checked(503);pass('old-registry-two-member-rollback-empty503');await w.restore(2,w.oldRows[2]);await checked();console.log('BLOCKED TUR69 SHARED_ADMIN_MEMBERSHIP_ROLLBACK_HTTP200')}finally{await w.restoreConfig(currentConfig);for(const i of ids)await w.restore(i,current[i])}
 await checked();assert.equal((await w.capture(1)).status,503);pass('current-membership-restored');
 for(const i of [0,2,3,4])assert.equal((await w.capture(i)).status,200);
 assert.equal(cases.length,19);
 return {scope:'CI_ONLY_FIXED_ROOT_SINGLE_KEY_ROTATION',cases,oldMembers:[0,1,2,3],newMembers:[0,2,3,4],membershipEpochs:[0,1],rootSerial:t.serial,rootDigest:t.digest,rootFence:t.fence,publicPins:w.pins,certificate:cert,signatureEvidence:w.evidence,memberCalls:w.counts,sharedAdminMembershipRollback:'BLOCKED_HTTP200',rootProgressAfterRotation:'NOT_IMPLEMENTED',membershipRecovery:'NOT_IMPLEMENTED',consensus:'NOT_IMPLEMENTED',visualState:'BASELINE_BEFORE_MEMBERSHIP_TESTS'};
}
