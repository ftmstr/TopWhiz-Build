/** Offline verification of public signed PG checkpoints and receiver event accounting. */
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createPublicKey,verify,createHash} from 'node:crypto';
import {canonicalBytes} from '../src/canonical.mjs';
import {rootStateMessage,rootChallengeMessage,validRoot} from './tur65-root-read.mjs';
const v=JSON.parse(readFileSync(process.argv[2],'utf8'));
assert.equal(v.head,process.env.TOPWHIZ_EXPECTED_HEAD);assert.equal(v.runtimes.length,2);assert.equal(v.portsClosed,true);assert.equal(v.globalDenied,0);assert.equal(v.release,'HARD_NO_GO');
const key=pin=>{const p=Buffer.from(pin,'base64url');assert.equal(p.length,32);return createPublicKey({key:Buffer.concat([Buffer.from('302a300506032b6570032100','hex'),p]),format:'der',type:'spki'})};
const sig=(k,msg,s)=>{const b=Buffer.from(s,'base64url');assert.equal(b.length,64);assert.ok(verify(null,canonicalBytes(msg),k,b))};
let records=0,blocked=0;
for(const r of v.runtimes){
 assert.equal(r.cases.length,6);assert.ok(r.pgVersion>=160000&&r.pgVersion<170000);assert.equal(r.acl.filter(x=>x.sqlstate==='42501').length,9);
 const a=key(r.publicPins.TPW_ROOT_ISSUER_PIN),b=key(r.publicPins.TPW_ROOT_READER_PIN),nonces=new Set();
 for(const e of r.signatures){assert.ok(validRoot(e.state));assert.equal(Buffer.from(e.nonce,'base64url').length,32);assert.ok(!nonces.has(e.nonce));nonces.add(e.nonce);sig(a,rootStateMessage(e.state),e.proof);sig(b,rootChallengeMessage(e.nonce,e.state,e.proof),e.signature);records+=2}
 for(const c of r.cases){
  const commit=c.events.find(e=>e.seq===c.commitObservedSeq);assert.equal(commit.type,'independent-reader-observed-commit');assert.equal(commit.serial,c.initialSerial+1);
  const data=c.events.filter(e=>e.type==='receiver-data');assert.equal(data.reduce((s,e)=>s+e.bytes,0),c.receiver.bytes);assert.equal(data.filter(e=>e.seq>commit.seq).reduce((s,e)=>s+e.bytes,0),c.receiver.postCommitApplicationBytes);
  assert.equal(c.receiver.sha256,createHash('sha256').update(Buffer.alloc(c.receiver.bytes,0x54)).digest('hex'));assert.deepEqual(c.newAdmission,{status:503,bytes:0});
  if(c.result==='BLOCKED_POST_COMMIT_APPLICATION_BYTES'){assert.ok(c.receiver.postCommitApplicationBytes>0);blocked++}
 }
}
assert.equal(blocked,4);assert.ok(records>0);console.log('PASS TUR76 offline public signatures '+records+'; four measured negative delivery cases remain BLOCKED');
