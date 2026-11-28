/** Fixed-root, one-rotation CI experiment. No production consensus claim. */
import {canonicalHash} from '../src/canonical.mjs';
import {decode,verify,b64url} from '../src/revision-proofs.mjs';
export const OLD=[0,1,2,3],NEW=[0,2,3,4];
const HASH=/^[a-f0-9]{64}$/;
export const memberHash=(pins,epoch)=>canonicalHash(['TPW_CI_MEMBERS_V1',epoch,(epoch===0?OLD:NEW).map(i=>[i,pins[i]])]);
export const transitionMessage=(t,id)=>['TPW_CI_MEMBERSHIP_VOTE_V1',id,t.from,t.to,t.oldHash,t.newHash,t.serial,t.digest,t.fence,t.proposal];
export const liveMessage=v=>['TPW_CI_MEMBERSHIP_READ_V1',v.id,v.nonce,v.epoch,v.members,v.serial,v.digest,v.fence];
export async function validTransition(t,pins){
 if(!t||Object.keys(t).sort().join('|')!=='digest|fence|from|newHash|oldHash|proposal|serial|to'||t.from!==0||t.to!==1||!Number.isSafeInteger(t.serial)||t.serial<1||![t.digest,t.fence,t.proposal].every(x=>typeof x==='string'&&HASH.test(x)))throw Error('MEMBERSHIP_TRANSITION_SHAPE');
 if(t.oldHash!==await memberHash(pins,0)||t.newHash!==await memberHash(pins,1))throw Error('MEMBERSHIP_HASH');
}
async function signature(pin,msg,sig){const k=await crypto.subtle.importKey('raw',decode(pin,32),'Ed25519',false,['verify']);await verify(k,msg,sig)}
export async function verifyJoint(cert,pins){
 if(!cert||Object.keys(cert).sort().join('|')!=='transition|votes'||!Array.isArray(cert.votes)||cert.votes.length>5)throw Error('JOINT_SHAPE');
 await validTransition(cert.transition,pins);
 const ids=new Set();
 for(const v of cert.votes){if(!v||Object.keys(v).sort().join('|')!=='id|signature'||!Number.isInteger(v.id)||v.id<0||v.id>4||ids.has(v.id))throw Error('JOINT_DUPLICATE');await signature(pins[v.id],transitionMessage(cert.transition,v.id),v.signature);ids.add(v.id)}
 if(OLD.filter(i=>ids.has(i)).length<3||NEW.filter(i=>ids.has(i)).length<3)throw Error('JOINT_QUORUM');
}
export function pinsFrom(env){return Array.from({length:5},(_,i)=>env['TPW_MEMBER_PIN_'+i])}
async function json(res,limit){if(res.status!==200||!res.headers.get('cache-control')?.includes('no-store'))throw Error('MEMBERSHIP_UNAVAILABLE');const raw=await res.text();if(raw.length>limit)throw Error('MEMBERSHIP_LIMIT');return JSON.parse(raw)}
export async function readMembership(env,state,fence,existingPins){
 const pins=pinsFrom(env);if(pins.some(x=>typeof x!=='string')||new Set([...existingPins,...pins]).size!==13)throw Error('MEMBERSHIP_PINS');
 const nonce=b64url(crypto.getRandomValues(new Uint8Array(32)));
 const config=await json(await env.TPW_MEMBERSHIP.fetch(new Request('https://tpw-membership.invalid/config')),12000);
 if(!config||Object.keys(config).sort().join('|')!=='certificate|epoch'||![0,1].includes(config.epoch))throw Error('MEMBERSHIP_CONFIG');
 const epoch=config.epoch,members=await memberHash(pins,epoch);
 if(epoch===0){if(config.certificate!==null)throw Error('MEMBERSHIP_GENESIS')}
 else{await verifyJoint(config.certificate,pins);const t=config.certificate.transition;if(t.serial!==state.serial||t.fence!==fence||t.digest!==await canonicalHash(['TPW_CI_PG_ROOT_STATE_V1',state.serial,state.generation,state.operation,state.epoch,state.headsHash,state.previous]))throw Error('MEMBERSHIP_FIXED_ROOT')}
 const digest=await canonicalHash(['TPW_CI_PG_ROOT_STATE_V1',state.serial,state.generation,state.operation,state.epoch,state.headsHash,state.previous]);
 const results=await Promise.allSettled((epoch===0?OLD:NEW).map(async id=>{
  let timer;try{return await Promise.race([new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error('MEMBER_TIMEOUT')),2000)}),(async()=>{
   const v=await json(await env['TPW_MEMBER_'+id].fetch(new Request('https://tpw-member.invalid/read?nonce='+nonce)),2048);
   if(!v||Object.keys(v).sort().join('|')!=='digest|epoch|fence|id|members|nonce|serial|signature'||v.id!==id||v.nonce!==nonce||v.epoch!==epoch||v.members!==members||v.serial!==state.serial||v.digest!==digest||v.fence!==fence)throw Error('MEMBER_MISMATCH');
   await signature(pins[id],liveMessage(v),v.signature);return id;
  })()]);}finally{clearTimeout(timer)}
 }));
 if(results.filter(x=>x.status==='fulfilled').length<3)throw Error('MEMBER_QUORUM');
 return canonicalHash([epoch,members,config.certificate]);
}
