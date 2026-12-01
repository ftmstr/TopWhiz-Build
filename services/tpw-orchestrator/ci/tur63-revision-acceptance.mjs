/** TUR63 runtime cases. CI harness deliberately retains administrative access to both D1 stores. */
import assert from 'node:assert/strict';
import {sign} from 'node:crypto';
import {canonicalBytes,canonicalHash} from '../src/canonical.mjs';
import {transitionMessage} from './tur63-revision-worker.mjs';
export async function testRevisionAuthority({db,adb,seed,state,init,old,snapshot,restore,advance,checked,transitionKeys,wrongKeys}){
 const cases=[];const pass=n=>{cases.push(n);console.log('PASS TUR63 '+n)};
 const heads=async()=> (await db.prepare('SELECT variant_key,revision_hash FROM tpw_revision_heads ORDER BY variant_key').all()).results.map(x=>[x.variant_key,x.revision_hash]);
 const authority=async()=>adb.prepare('SELECT * FROM checkpoint WHERE singleton=1').first();
 const restoreAuthority=async row=>{
  const q=await adb.prepare('UPDATE checkpoint SET serial=?,generation=?,operation=?,epoch=?,heads_hash=?,generation_signature=? WHERE singleton=1').bind(row.serial,row.generation,row.operation,row.epoch,row.heads_hash,row.generation_signature).run();assert.equal(q.meta.changes,1);assert.deepEqual(await authority(),row);
 };
 const send=async(command,key=transitionKeys)=>{
  const signature=sign(null,canonicalBytes(transitionMessage(command)),key.privateKey).toString('base64url');
  const res=await fetch('http://127.0.0.1:3119/revision',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({command,signature}),signal:AbortSignal.timeout(5000)});
  assert.equal(await res.text(),'');assert.match(res.headers.get('cache-control')||'',/no-store/);return res.status;
 };
 const before=await heads(),oldAuthority=await authority();assert.equal(oldAuthority.serial,1);
 const target=before.find(p=>p[1]===seed.rev);assert.ok(target);
 const a=await seed.prepareDeviceRevision('tur63_a','6.8',seed.rev),b=await seed.prepareDeviceRevision('tur63_b','6.9',seed.rev);
 const race=await Promise.allSettled([a.retry(),b.retry()]);
 assert.equal(race.filter(x=>x.status==='fulfilled').length,1);assert.equal(race.filter(x=>x.status==='rejected').length,1);
 const winner=race.find(x=>x.status==='fulfilled').value;assert.equal(winner.state,'APPENDED');pass('content-revision-concurrent-writers');
 const after=await heads(),next=after.find(p=>p[0]===target[0])[1];assert.equal(next,winner.revisionHash);assert.notEqual(next,seed.rev);
 const row=await db.prepare('SELECT previous_hash FROM tpw_device_revisions WHERE revision_hash=?').bind(next).first();assert.equal(row.previous_hash,seed.rev);
 const newer=await state();assert.equal(newer.generation,init.generation);assert.equal(newer.epoch,init.epoch);assert.equal(newer.operation,init.operation);
 await checked(503);pass('uncheckpointed-device-revision-empty503');
 const command={serial:1,generation:init.generation,operation:init.operation,epoch:init.epoch,variant:target[0],previous:seed.rev,next,before,after};
 assert.equal(await canonicalHash(before),oldAuthority.heads_hash);
 assert.equal(await send(command,wrongKeys),503);assert.deepEqual(await authority(),oldAuthority);pass('wrong-transition-pin');
 assert.equal(await send({...command,previous:'f'.repeat(64)}),503);assert.deepEqual(await authority(),oldAuthority);pass('wrong-previous-head');
 const two=await Promise.all([send(command),send(command)]);assert.deepEqual(two.sort(),[204,503]);pass('concurrent-signed-authority-cas');
 const currentAuthority=await authority();assert.equal(currentAuthority.serial,2);assert.equal(currentAuthority.generation,oldAuthority.generation);assert.equal(currentAuthority.epoch,oldAuthority.epoch);assert.equal(currentAuthority.operation,oldAuthority.operation);assert.equal(currentAuthority.heads_hash,await canonicalHash(after));
 const html=await checked();assert.match(html,/data-generation="2"/);assert.ok(html.includes(race[0].status==='fulfilled'?'6.8 inch':'6.9 inch'));pass('device-only-monotonic-advance');
 assert.equal(await send(command),503);assert.deepEqual(await authority(),currentAuthority);pass('signed-transition-replay');
 const forkNext='e'.repeat(64),forkAfter=before.map(p=>p[0]===target[0]?[p[0],forkNext]:p);
 assert.equal(await send({...command,next:forkNext,after:forkAfter}),503);assert.deepEqual(await authority(),currentAuthority);pass('signed-stale-serial-fork-command');
 const current=await snapshot(db);
 try{await db.prepare('UPDATE tpw_revision_heads SET revision_hash=? WHERE variant_key=?').bind(seed.rev,target[0]).run();await checked(503);pass('old-device-head-replay-empty503')}finally{await restore(db,current)}await checked();
 try{await restore(db,old);await checked(503);await checked(503,'/tpw-ci-interactive/en?news=CURRENT');pass('complete-content-snapshot-device-rollback')}finally{await restore(db,current)}await checked();
 await seed.revoke();const revoked=await state();assert.equal(revoked.epoch,1);assert.equal((await advance(2,revoked)).meta.changes,1);await checked(503);pass('revocation-after-device-advance');
 const revokedSnapshot=await snapshot(db),revokedAuthority=await authority();
 try{
  await restore(db,current);await checked(503);pass('content-only-epoch-rollback');
  // Deliberate negative demonstration: the shared CI administrator can roll back BOTH stores.
  // A fresh nonce does not prove durable monotonicity if the signing authority is also rolled back.
  await restore(db,old);await restoreAuthority(oldAuthority);assert.match(await checked(),/data-generation="2"/);console.log('BLOCKED TUR63 co-rollback returns HTTP200; authority monotonicity not independent of CI administrator');
 }finally{await restore(db,revokedSnapshot);await restoreAuthority(revokedAuthority)}
 await checked(503);assert.equal(cases.length,12);
 return {scope:'CI_ONLY_SIGNED_SINGLE_VARIANT_TRANSITION',cases,oldSnapshotHash:old.hash,currentSnapshotHash:current.hash,revokedSnapshotHash:revokedSnapshot.hash,oldSerial:1,newSerial:2,generation:init.generation,epoch:init.epoch,previousHead:seed.rev,newHead:next,authorityRollback:'BLOCKED_CO_ROLLBACK_HTTP200',coRollbackObservedStatus:200,independentProductionIAM:'NOT_VERIFIED',contentTables:15,transitionSigner:'SEPARATE_ED25519_PIN',forkScope:'SIGNED_STALE_SERIAL_COMMAND_NOT_COMMITTED_ALTERNATE_REVISION',hostAdminTrust:'BOTH_D1_STORES'};
}
