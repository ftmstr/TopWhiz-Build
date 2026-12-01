/** Offline independent public pin verification of demonstrably premature trusted-client ACK. */
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createPublicKey,verify} from 'node:crypto';
import {canonicalBytes} from '../src/canonical.mjs';
const v=JSON.parse(readFileSync(process.argv[2],'utf8')),b=JSON.parse(readFileSync(process.argv[3],'utf8'));
assert.equal(v.head,process.env.TOPWHIZ_EXPECTED_HEAD);assert.equal(b.head,v.head);
assert.equal(v.scope,'CI_ONLY_SIGNED_ACK_NOT_RECEIVER_LAST_BYTE');assert.equal(v.ackEvidence.length,2);
assert.equal(v.release,'HARD_NO_GO');assert.equal(v.receiverLastByte,'BLOCKED');assert.equal(v.sqlDoesNotVerifySignature,true);
const raw=Buffer.from(v.receiverAckPublicPin,'base64url');assert.equal(raw.length,32);
const key=createPublicKey({key:Buffer.concat([Buffer.from('302a300506032b6570032100','hex'),raw]),format:'der',type:'spki'});
const seen=new Set();
for(const a of v.ackEvidence){
 assert.equal(a.result,'BLOCKED_VALID_ACK_BEFORE_LAST_APPLICATION_BYTE');
 const m=a.message;assert.equal(m.length,7);assert.equal(m[0],'TPW_CI_RECEIVER_APP_ACK_V1');assert.equal(m[1],a.id);
 assert.equal(Buffer.from(m[4],'base64url').length,32);assert.ok(!seen.has(m[4]));seen.add(m[4]);
 assert.equal(m[6],8192);assert.equal(a.observedBytesAtAck,4096);assert.equal(a.claimedBytes,8192);
 const sig=Buffer.from(a.signature,'base64url');assert.equal(sig.length,64);assert.ok(verify(null,canonicalBytes(m),key,sig));
 const run=b.runtimes.find(r=>r.runtime===a.runtime);assert.ok(run);
 const c=run.cases.find(c=>c.id===a.id);assert.ok(c&&c.mode==='buffer');
 const at=c.events.find(x=>x.seq===a.seq);assert.equal(at.type,'trusted-ack-before-final-application-read');
 assert.equal(c.events.filter(x=>x.type==='receiver-data'&&x.seq<a.seq).reduce((s,x)=>s+x.bytes,0),4096);
 assert.equal(c.events.filter(x=>x.type==='receiver-data'&&x.seq>a.seq).reduce((s,x)=>s+x.bytes,0),4096);
 const resume=c.events.find(x=>x.type==='receiver-resume');assert.ok(resume.seq>a.seq);
 assert.equal(c.receiver.postCommitApplicationBytes,4096);
 assert.equal(c.final.acks.length,1);
}
console.log('PASS TUR80 offline two signed ACK observations; BLOCKED prematurity proves no last-byte guarantee');
