/** Actual four local workerd/D1 witness stores. Shared CI admin is intentionally NOT independent. */
import assert from 'node:assert/strict';
import {generateKeyPairSync,randomBytes,sign,verify} from 'node:crypto';
import {join} from 'node:path';
import {canonicalBytes,canonicalHash} from '../src/canonical.mjs';
import {rootStateMessage} from './tur65-root-read.mjs';
import {witnessMessage} from './tur67-witness-read.mjs';
const pin=k=>k.publicKey.export({type:'spki',format:'der'}).subarray(-32).toString('base64url');
export async function openWitnesses({ci,tmp,common,baseWorker,esbuild,Miniflare,convertV4MiniflareOptions,Resp,issuerPin,existingPins}){
 const instances=[],dbs=[],keys=Array.from({length:4},()=>generateKeyPairSync('ed25519')),wrong=generateKeyPairSync('ed25519');
 const modes=['normal','normal','normal','normal'],last=[],counts=[0,0,0,0],bindings={TPW_CI_WITNESS_REQUIRED:'1'},services={};
 assert.equal(new Set([...existingPins,...keys.map(pin)]).size,12);
 const url=id=>'http://127.0.0.1:'+(3121+id);
 let closed=false;
 const close=async()=>{if(closed)return;closed=true;await Promise.all(instances.map(x=>x.dispose()));for(let i=0;i<instances.length;i++)await assert.rejects(fetch(url(i)+'/read',{signal:AbortSignal.timeout(3000)}))};
 const get=async id=>dbs[id].prepare('SELECT * FROM witness WHERE singleton=1').first();
 const restore=async(id,row)=>{
  const q=await dbs[id].prepare('UPDATE witness SET serial=?,generation=?,epoch=?,digest=?,fence=? WHERE singleton=1').bind(row.serial,row.generation,row.epoch,row.digest,row.fence).run();
  assert.equal(q.meta.changes,1);assert.deepEqual(await get(id),row);
 };
 const send=async(id,row)=>{
  const response=await fetch(url(id)+'/advance',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({state:row.payload,proof:row.proof}),signal:AbortSignal.timeout(5000)});
  assert.equal(await response.text(),'');return response.status;
 };
 const capture=async(id,nonce)=>{
  const res=await fetch(url(id)+'/read?nonce='+nonce,{signal:AbortSignal.timeout(3000)});assert.equal(res.status,200);const v=await res.json();
  assert.equal(v.id,id);assert.equal(v.nonce,nonce);assert.ok(verify(null,canonicalBytes(witnessMessage(id,nonce,v.serial,v.digest,v.fence)),keys[id].publicKey,Buffer.from(v.signature,'base64url')));return v;
 };
 try{
  await esbuild.build({...common,entryPoints:[join(ci,'tur67-witness-worker.mjs')],outfile:join(tmp,'witness.mjs')});
  for(let i=0;i<4;i++){
   const mf=new Miniflare(convertV4MiniflareOptions({host:'127.0.0.1',port:3121+i,cf:false,workers:[{...baseWorker,name:'tpw-witness-'+i,modulesRoot:tmp,modules:[{type:'ESModule',path:join(tmp,'witness.mjs')}],bindings:{TPW_WITNESS_ID:i,TPW_ROOT_ISSUER_PIN:issuerPin,TPW_WITNESS_PRIVATE:keys[i].privateKey.export({type:'pkcs8',format:'der'}).toString('base64')},d1Databases:{TPW_WITNESS_DB:'00000000-0000-0000-0000-00000000017'+i}}]}));
   instances.push(mf);assert.equal((await mf.ready).origin,url(i));
   const b=await mf.getBindings();assert.equal(b.TPW_DB,undefined);assert.equal(b.TPW_AUTHORITY_DB,undefined);
   dbs.push(b.TPW_WITNESS_DB);
   await dbs[i].prepare('CREATE TABLE witness(singleton INTEGER PRIMARY KEY CHECK(singleton=1),serial INTEGER NOT NULL CHECK(serial>0),generation INTEGER NOT NULL,epoch INTEGER NOT NULL,digest TEXT NOT NULL,fence TEXT NOT NULL)').run();
   bindings['TPW_WITNESS_PIN_'+i]=pin(keys[i]);
   services['TPW_WITNESS_'+i]=async req=>{
    counts[i]++;
    try{
     const u=new URL(req.url);
     if(req.method!=='GET'||u.origin!=='https://tpw-witness.invalid'||u.pathname!=='/read'||[...u.searchParams].length!==1||!/^[A-Za-z0-9_-]{43}$/.test(u.searchParams.get('nonce')||'')||modes[i]==='partition')return new Resp(null,{status:503});
     const res=await fetch(url(i)+u.pathname+u.search,{signal:AbortSignal.timeout(1500),redirect:'error'});if(res.status!==200)return new Resp(null,{status:503});
     let v=await res.json();
     if(modes[i]==='replay'){assert.ok(last[i]);v=last[i]}
     else if(modes[i]==='wrong-pin')v.signature=sign(null,canonicalBytes(witnessMessage(i,v.nonce,v.serial,v.digest,v.fence)),wrong.privateKey).toString('base64url');
     else if(modes[i]==='duplicate-id')v.id=(i+1)%4;
     else last[i]=v;
     return new Resp(JSON.stringify(v),{headers:{'Cache-Control':'private, no-store','Content-Type':'application/json'}});
    }catch{return new Resp(null,{status:503})}
   };
  }
  return {bindings,services,counts,get,restore,send,capture,publicPins:keys.map(pin),mode:(i,m)=>{modes[i]=m},close,initialize:async row=>{assert.deepEqual(await Promise.all(keys.map((_,i)=>send(i,row))),[204,204,204,204])}};
 }catch(e){await close();throw e}
}
export async function testWitnesses({witnesses:w,rootAuthority:p,db,adb,seed,state,init,old,snapshot,restore,advance,checked}){
 const cases=[],ids=[0,1,2,3],pass=n=>{cases.push(n);console.log('PASS TUR67 '+n)};
 const rows=()=>Promise.all(ids.map(i=>w.get(i)));
 const restoreRows=async r=>Promise.all(ids.map(i=>w.restore(i,r[i])));
 const arow=()=>adb.prepare('SELECT * FROM checkpoint WHERE singleton=1').first();
 const arestore=async r=>{await adb.prepare('UPDATE checkpoint SET serial=?,generation=?,operation=?,epoch=?,heads_hash=?,generation_signature=? WHERE singleton=1').bind(r.serial,r.generation,r.operation,r.epoch,r.heads_hash,r.generation_signature).run();assert.deepEqual(await arow(),r)};
 const oldWitness=await rows(),oldAuthority=await arow(),oldRoot=await p.get();
 for(const mode of ['partition','wrong-pin','replay','duplicate-id']){
  w.mode(0,mode);try{await checked();pass('one-'+mode+'-tolerated');w.mode(1,mode);await checked(503);pass('two-'+mode+'-empty503')}finally{w.mode(0,'normal');w.mode(1,'normal')}await checked();
 }
 await seed.advance();const newer=await state();assert.equal(newer.generation,3);assert.equal((await advance(1,newer)).meta.changes,1);
 const next=await p.make(oldRoot,newer);assert.equal(await p.publish(oldRoot,next),true);
 await checked(503);pass('unwitnessed-root-empty503');
 const bad=await p.make(oldRoot,newer,p.wrong);assert.equal(await w.send(0,bad),503);pass('wrong-root-issuer-transition');
 const fork=await p.make(oldRoot,{...newer,headsHash:'f'.repeat(64)});
 const race=await Promise.all([w.send(0,next),w.send(0,fork)]);assert.deepEqual(race.sort(),[204,503]);pass('physical-witness-conflicting-cas');
 // Start controlled split from the same old state; this is a test admin reset, not a permitted protocol transition.
 await w.restore(0,oldWitness[0]);
 assert.deepEqual(await Promise.all([w.send(0,next),w.send(1,next),w.send(2,fork),w.send(3,next)]),[204,204,204,204]);
 const nonce=randomBytes(32).toString('base64url');
 const x0=await w.capture(0,nonce),x1=await w.capture(1,nonce),x3=await w.capture(3,nonce),y2=await w.capture(2,nonce);
 assert.equal(x0.serial,y2.serial);assert.notEqual(x0.fence,y2.fence);assert.equal(x0.fence,x1.fence);assert.equal(x0.fence,x3.fence);
 await checked();pass('three-matching-one-conflicting');
 // Model exactly one equivocating witness (1): admin rollback, then valid alternative signed transition.
 await w.restore(1,oldWitness[1]);assert.equal(await w.send(1,fork),204);
 const y1=await w.capture(1,nonce);assert.equal(y1.fence,y2.fence);
 assert.equal(new Set([x0.id,x1.id]).size,2);assert.equal(new Set([y1.id,y2.id]).size,2);
 console.log('BLOCKED TUR67 TWO_OF_THREE_CONFLICTING_CERTIFICATES: actual distinct signed votes AB and BC');
 assert.equal(new Set([y1.id,y2.id]).size,2);await checked(503);pass('two-by-two-split-no-three-of-four');
 // Honest witnesses 0,2,3 did not equivocate; witness 2 refuses conflicting same-serial transition.
 assert.equal(await w.send(2,next),503);pass('honest-same-serial-fork-rejected');
 // Restore the experiment to a coherent current state using explicit admin reset.
 await w.restore(1,oldWitness[1]);await w.restore(2,oldWitness[2]);assert.deepEqual(await Promise.all([w.send(1,next),w.send(2,next)]),[204,204]);await checked();
 assert.deepEqual(await Promise.all(ids.map(i=>w.send(i,next))),[503,503,503,503]);pass('signed-transition-replay');
 const currentWitness=await rows(),currentRoot=await p.get(),currentAuthority=await arow(),current=await snapshot(db);
 await w.restore(0,oldWitness[0]);try{await checked();pass('one-stale-witness-tolerated');await w.restore(1,oldWitness[1]);await checked(503);pass('two-stale-witness-empty503')}finally{await restoreRows(currentWitness)}await checked();
 await seed.revoke();const revoked=await state();assert.equal(revoked.epoch,1);assert.equal((await advance(2,revoked)).meta.changes,1);
 const r3=await p.make(currentRoot,revoked);assert.equal(await p.publish(currentRoot,r3),true);assert.deepEqual(await Promise.all(ids.map(i=>w.send(i,r3))),[204,204,204,204]);
 await checked(503);pass('authority-epoch-revocation');
 const revokedWitness=await rows(),revokedRoot=await p.get(),revokedAuthority=await arow(),revokedSnapshot=await snapshot(db);
 try{
  await restore(db,old);await arestore(oldAuthority);await p.ownerRestore(oldRoot);await checked(503);pass('root-owner-triple-rollback-witness-current');
  await p.superRestore(revokedRoot);await p.superRestore(oldRoot);await checked(503);pass('root-superuser-triple-rollback-witness-current');
  await w.restore(0,oldWitness[0]);await checked(503);pass('triple-plus-one-witness-rollback');
  await w.restore(1,oldWitness[1]);await checked(503);pass('triple-plus-two-witness-rollback');
  await w.restore(2,oldWitness[2]);assert.match(await checked(),/data-generation="2"/);console.log('BLOCKED TUR67 SHARED_ADMIN_THRESHOLD_ROLLBACK_HTTP200');
 }finally{await restore(db,revokedSnapshot);await arestore(revokedAuthority);await p.superRestore(revokedRoot);await restoreRows(revokedWitness)}
 await checked(503);pass('revoked-all-state-restore');
 assert.equal(cases.length,23);
 return {scope:'CI_ONLY_3_OF_4_FIXED_MEMBERSHIP',cases,witnessCounts:w.counts,threshold:3,members:4,assumedByzantine:1,minimumIntersection:2,oldSnapshotHash:old.hash,currentSnapshotHash:current.hash,revokedSnapshotHash:revokedSnapshot.hash,rootSerials:[1,2,3],twoOfThreeFork:'BLOCKED_CONFLICTING_SIGNED_CERTIFICATES',forkEvidence:{serial:x0.serial,nonce,xVotes:[x0,x1,x3],yVotes:[y1,y2],publicPins:w.publicPins,canonicalMessages:[x0,x1,x3,y1,y2].map(v=>witnessMessage(v.id,v.nonce,v.serial,v.digest,v.fence))},sharedAdminRollback:'BLOCKED_THRESHOLD_ROLLBACK_HTTP200',rootOwnerTripleRollbackWithCurrentWitnesses:'EMPTY503',rootSuperuserTripleRollbackWithCurrentWitnesses:'EMPTY503',witnessStorage:'FOUR_DISPOSABLE_WORKERD_D1_STORES_SHARED_CI_ADMIN',witnessMembershipRevocation:'NOT_IMPLEMENTED',consensusProtocol:'NOT_IMPLEMENTED',visualState:'BASELINE_BEFORE_WITNESS_TESTS'};
}
