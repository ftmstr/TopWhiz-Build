/** Offline public pin and assertion-record verification, not physical delivery proof. */
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createPublicKey,verify} from 'node:crypto';
import {canonicalBytes} from '../src/canonical.mjs';
const v=JSON.parse(readFileSync(process.argv[2],'utf8')),b=JSON.parse(readFileSync(process.argv[3],'utf8'));
assert.equal(v.head,process.env.TOPWHIZ_EXPECTED_HEAD);assert.equal(b.head,v.head);
assert.equal(v.receiverLastByte,'BLOCKED');assert.equal(v.release,'HARD_NO_GO');assert.deepEqual(v.signerExit,{code:0,signal:null});
const key=p=>{const raw=Buffer.from(p,'base64url');assert.equal(raw.length,32);return createPublicKey({key:Buffer.concat([Buffer.from('302a300506032b6570032100','hex'),raw]),format:'der',type:'spki'})};
const expected=[['not-terminal',false],['wrong-signer',false],['stale-generation',false],['wrong-content-digest',false],['accepted-claim',true],['nonce-reuse-across-lease',false],['fresh-nonce-other-lease',true],['quarantined-late-ack',false]];
assert.equal(v.runtimes.length,2);
for(const r of v.runtimes){
 assert.equal(r.approvedPin,b.receiverAckPublicPin);assert.notEqual(r.foreignPin,r.approvedPin);
 assert.notEqual(r.signerPid,r.coordinatorPid);assert.equal(r.identityCount,6);assert.ok(r.pgVersion>=160000&&r.pgVersion<170000);
 assert.deepEqual(r.records.map(x=>[x.name,x.accepted]),expected);
 const a=key(r.approvedPin),f=key(r.foreignPin);
 for(const x of r.records){const s=Buffer.from(x.signature,'base64url');assert.equal(s.length,64);const m=canonicalBytes(x.message);assert.ok(verify(null,m,x.signer==='foreign'?f:a,s));if(x.signer==='foreign')assert.equal(verify(null,m,a,s),false)}
 assert.equal(r.records[4].message[4],r.records[5].message[4]);assert.notEqual(r.records[4].message[1],r.records[5].message[1]);assert.notEqual(r.records[6].message[4],r.records[4].message[4]);
 assert.deepEqual(r.ackLoss,{kind:'COORDINATOR_DISCARDED_SUCCESSFUL_RESPONSE',readerConfirmed:true,duplicateRejected:true,unchanged:true});
 assert.equal(r.sqlSignatureVerification,'NOT_IMPLEMENTED');assert.equal(r.directReceiverRoleBoundary,'BLOCKED');
}
console.log('PASS TUR81 offline 16 signed claim records; no independent delivery or SQL signature guarantee');
