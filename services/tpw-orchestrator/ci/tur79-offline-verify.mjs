import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createPublicKey,verify,createHash} from 'node:crypto';
import {canonicalBytes,canonicalHash} from '../src/canonical.mjs';
const v=JSON.parse(readFileSync(process.argv[2],'utf8'));assert.equal(v.head,process.env.TOPWHIZ_EXPECTED_HEAD);assert.equal(v.runtimes.length,2);assert.equal(v.portsClosed,true);assert.equal(v.receiverLastByte,'BLOCKED');
const pin=Buffer.from(v.publicPin,'base64url');assert.equal(pin.length,32);const key=createPublicKey({key:Buffer.concat([Buffer.from('302a300506032b6570032100','hex'),pin]),format:'der',type:'spki'});const bySeq=new Map();
for(const r of v.receipts){assert.ok(!bySeq.has(r.seq));assert.ok(verify(null,canonicalBytes(r.message),key,Buffer.from(r.signature,'base64url')));bySeq.set(r.seq,r)}
let blocked=0,count=0;for(const r of v.runtimes){assert.equal(r.cases.length,3);assert.equal(r.acl.length,10);assert.equal(new Set(r.identities.map(x=>x.pid)).size,5);
 for(const c of r.cases){count++;const data=c.events.filter(e=>e.type==='receiver-data');assert.equal(data.reduce((a,b)=>a+b.bytes,0),c.receiver.bytes);assert.equal(c.receiver.sha256,createHash('sha256').update(Buffer.alloc(c.receiver.bytes,0x54)).digest('hex'));
 for(const e of c.events.filter(e=>e.type==='ledger-observed')){const x=bySeq.get(e.seq);assert.equal(x.message[1],c.id);assert.equal(await canonicalHash(x.message),e.digest)}
 if(c.mode==='buffer'){assert.equal(c.final.asset.phase,'effective_local');assert.equal(data.filter(e=>e.seq>c.commitObservedSeq).reduce((a,b)=>a+b.bytes,0),4096);blocked++}
 if(c.mode==='disconnect')assert.equal(c.final.asset.phase,'quarantined');
 }}
assert.equal(count,6);assert.equal(blocked,2);console.log('PASS TUR79 offline signed local observations '+v.receipts.length+'; two negative delivery records BLOCKED');
