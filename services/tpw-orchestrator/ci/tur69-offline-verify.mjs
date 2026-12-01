/** Offline artifact check: public pins, canonical messages and Ed25519 signatures only. */
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createPublicKey,verify} from 'node:crypto';
import {canonicalBytes} from '../src/canonical.mjs';
import {transitionMessage,verifyJoint} from './tur69-membership-read.mjs';
const v=JSON.parse(readFileSync(process.argv[2],'utf8'));
assert.equal(v.scope,'CI_ONLY_FIXED_ROOT_SINGLE_KEY_ROTATION');
assert.equal(new Set(v.publicPins).size,5);assert.equal(v.publicPins.length,5);
await verifyJoint(v.certificate,v.publicPins);
for(const e of v.signatureEvidence){assert.equal(e.pin,v.publicPins[e.id]);assert.equal(Buffer.from(e.pin,'base64url').length,32);assert.equal(Buffer.from(e.signature,'base64url').length,64);const key=createPublicKey({key:Buffer.concat([Buffer.from('302a300506032b6570032100','hex'),Buffer.from(e.pin,'base64url')]),format:'der',type:'spki'});assert.ok(verify(null,canonicalBytes(e.message),key,Buffer.from(e.signature,'base64url')))}
for(const vote of v.certificate.votes)assert.ok(v.signatureEvidence.some(e=>e.id===vote.id&&e.signature===vote.signature&&JSON.stringify(e.message)===JSON.stringify(transitionMessage(v.certificate.transition,vote.id))));
assert.ok(v.signatureEvidence.length>=10);console.log('PASS TUR69 offline public-key Ed25519 archive '+v.signatureEvidence.length);
