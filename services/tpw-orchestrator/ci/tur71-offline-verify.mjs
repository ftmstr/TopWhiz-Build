import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createPublicKey,verify} from 'node:crypto';
import {canonicalBytes,canonicalHash} from '../src/canonical.mjs';
import {transitionMessage} from './tur69-membership-read.mjs';
import {verifyChain} from './tur71-progress-read.mjs';
import {rootStateMessage} from './tur65-root-read.mjs';
const v=JSON.parse(readFileSync(process.argv[2],'utf8'));
const check=(pin,message,sig)=>{assert.equal(Buffer.from(pin,'base64url').length,32);assert.equal(Buffer.from(sig,'base64url').length,64);const k=createPublicKey({key:Buffer.concat([Buffer.from('302a300506032b6570032100','hex'),Buffer.from(pin,'base64url')]),format:'der',type:'spki'});assert.ok(verify(null,canonicalBytes(message),k,Buffer.from(sig,'base64url')))};
assert.equal(v.scope,'CI_ONLY_BOUNDED_POST_ROTATION_ROOT_CHAIN');assert.equal(new Set([...v.publicPins,v.rootIssuerPin]).size,6);
const p=await verifyChain(v.certificate,v.rootChain,v.publicPins,v.rootIssuerPin);assert.equal(p.certHash,v.certificateHash);assert.equal(p.tip.serial,3);
for(const e of v.signatureEvidence){assert.equal(e.pin,v.publicPins[e.id]);check(e.pin,e.message,e.signature)}
for(const vote of v.certificate.votes)assert.ok(v.signatureEvidence.some(e=>e.id===vote.id&&e.signature===vote.signature&&JSON.stringify(e.message)===JSON.stringify(transitionMessage(v.certificate.transition,vote.id))));
for(const r of v.rootChain)check(v.rootIssuerPin,rootStateMessage(r.state),r.proof);
assert.equal(await canonicalHash(v.certificate),v.certificateHash);
console.log('PASS TUR71 offline public archive '+v.signatureEvidence.length+' member signatures and '+v.rootChain.length+' root signatures');
