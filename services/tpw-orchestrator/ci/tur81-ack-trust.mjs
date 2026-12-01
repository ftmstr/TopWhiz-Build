/** Bounded defensive tests over disposable synthetic leases. No production identities or data. */
import assert from 'node:assert/strict';
import {randomBytes,createHash,generateKeyPairSync,sign} from 'node:crypto';
import {canonicalBytes} from '../src/canonical.mjs';
const digest=createHash('sha256').update(Buffer.alloc(8192,0x54)).digest('hex');
const nonce=()=>randomBytes(32).toString('base64url');
const pin=k=>k.publicKey.export({type:'spki',format:'der'}).subarray(-32).toString('base64url');
export async function exerciseTrust(ledger,signer,runtime){
 const results=[],foreign=generateKeyPairSync('ed25519');
 const asset=async()=>{
  const id='trust-'+randomBytes(8).toString('hex'),token=randomBytes(16).toString('hex');
  await ledger.init(id);assert.equal(await ledger.writer('admit',id,token,1),true);return {id,token};
 };
 const finish=async a=>{
  assert.equal(await ledger.rights('request',a.id,'',1),true);
  assert.equal(await ledger.rights('drain',a.id,'',2),true);
  assert.equal(await ledger.writer('terminal',a.id,a.token,1),true);
  assert.equal(await ledger.rights('complete',a.id,'',2),true);
 };
 const msg=(a,n=nonce(),g=1,d=digest)=>['TPW_CI_RECEIVER_APP_ACK_V1',a.id,a.token,g,n,d,8192];
 const check=async(name,message,key,expected)=>{
  const signature=key==='foreign'?sign(null,canonicalBytes(message),foreign.privateKey).toString('base64url'):await signer.sign(message);
  const accepted=await ledger.receiverAck(message,signature);assert.equal(accepted,expected);
  results.push({name,message,signature,signer:key,accepted});
  return {message,signature};
 };
 const a=await asset();
 await check('not-terminal',msg(a),'approved',false);
 await finish(a);
 await check('wrong-signer',msg(a),'foreign',false);
 await check('stale-generation',msg(a,nonce(),2),'approved',false);
 await check('wrong-content-digest',msg(a,nonce(),1,'0'.repeat(64)),'approved',false);
 const n=nonce(),first=await check('accepted-claim',msg(a,n),'approved',true);
 // Model an application deliberately discarding a successful ACK response, not network loss.
 const observed=await ledger.state(a.id);assert.equal(observed.acks.length,1);
 assert.equal(observed.acks[0].nonce,n);assert.equal(observed.acks[0].sha256,digest);
 assert.equal(await ledger.receiverAck(first.message,first.signature),false);
 assert.deepEqual((await ledger.state(a.id)).acks,observed.acks);
 const b=await asset();await finish(b);
 await check('nonce-reuse-across-lease',msg(b,n),'approved',false);
 assert.equal((await ledger.state(b.id)).acks.length,0);
 await check('fresh-nonce-other-lease',msg(b),'approved',true);
 const q=await asset();assert.equal(await ledger.rights('request',q.id,'',1),true);
 assert.equal(await ledger.rights('drain',q.id,'',2),true);assert.equal(await ledger.rights('timeout',q.id,'',2),true);
 await check('quarantined-late-ack',msg(q),'approved',false);
 assert.equal((await ledger.state(q.id)).acks.length,0);
 console.log('PASS TUR81 '+runtime+' bounded signed claim validation 8/8; duplicate rejected; reader reconciliation PASS; delivery guarantee BLOCKED');
 return {runtime,pgVersion:ledger.version,identityCount:ledger.identities.length,approvedPin:signer.pin,foreignPin:pin(foreign),signerPid:signer.pid,coordinatorPid:process.pid,records:results,ackLoss:{kind:'COORDINATOR_DISCARDED_SUCCESSFUL_RESPONSE',readerConfirmed:true,duplicateRejected:true,unchanged:true},receiverLastByte:'BLOCKED',sqlSignatureVerification:'NOT_IMPLEMENTED',directReceiverRoleBoundary:'BLOCKED',physicalPacketLoss:'NOT_RUN',independentProductionIAM:'NOT_VERIFIED'};
}
