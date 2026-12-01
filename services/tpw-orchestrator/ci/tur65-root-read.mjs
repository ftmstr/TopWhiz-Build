/** CI-only root fence, independently pinned root state and nonce signatures. */
import {canonicalHash} from '../src/canonical.mjs';
import {decode,verify,b64url} from '../src/revision-proofs.mjs';
import {readWitnessQuorum} from './tur67-witness-read.mjs';
import {readMembership} from './tur69-membership-read.mjs';
import {readProgress} from './tur71-progress-read.mjs';
const HASH=/^[a-f0-9]{64}$/;
const positive=n=>Number.isSafeInteger(n)&&n>0;
export const rootStateMessage=s=>['TPW_CI_PG_ROOT_STATE_V1',s.serial,s.generation,s.operation,s.epoch,s.headsHash,s.previous];
export const rootChallengeMessage=(nonce,s,proof)=>['TPW_CI_PG_ROOT_CHALLENGE_V1',nonce,rootStateMessage(s),proof];
export function validRoot(s){
 return s&&Object.keys(s).sort().join('|')==='epoch|generation|headsHash|operation|previous|serial'&&positive(s.serial)&&positive(s.generation)&&Number.isSafeInteger(s.epoch)&&s.epoch>=0&&[s.operation,s.headsHash,s.previous].every(x=>typeof x==='string'&&HASH.test(x));
}
export async function readRootFence(env,c){
 const pins=[env.TPW_ROOT_ISSUER_PIN,env.TPW_ROOT_READER_PIN,env.TPW_CHECKPOINT_PUBLIC_KEY,env.TPW_SYNC_AUTHORITY_PUBLIC_KEY,env.TPW_SYNC_CI_PUBLIC_KEY,env.TPW_EDITOR_PUBLIC_KEY,env.TPW_LICENSE_PUBLIC_KEY,env.TPW_REVOCATION_PUBLIC_KEY];
 if(new Set(pins).size!==8||!env.TPW_ROOT)throw Error('ROOT_PIN_SEPARATION');
 const nonce=b64url(crypto.getRandomValues(new Uint8Array(32)));
 let timer;
 try{
  const deadline=new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error('ROOT_TIMEOUT')),5000)});
  return await Promise.race([deadline,(async()=>{
   const res=await env.TPW_ROOT.fetch(new Request('https://tpw-root.invalid/checkpoint?nonce='+nonce));
   if(res.status!==200||!res.headers.get('cache-control')?.includes('no-store')||!res.headers.get('content-type')?.startsWith('application/json'))throw Error('ROOT_UNAVAILABLE');
   const raw=await res.text();if(raw.length>4096)throw Error('ROOT_LIMIT');
   const v=JSON.parse(raw);
   if(!v||Object.keys(v).sort().join('|')!=='nonce|proof|signature|state'||v.nonce!==nonce||!validRoot(v.state))throw Error('ROOT_ENVELOPE');
   const a=await crypto.subtle.importKey('raw',decode(pins[0],32),'Ed25519',false,['verify']);
   const b=await crypto.subtle.importKey('raw',decode(pins[1],32),'Ed25519',false,['verify']);
   await verify(a,rootStateMessage(v.state),v.proof);
   await verify(b,rootChallengeMessage(nonce,v.state,v.proof),v.signature);
   if(['serial','generation','operation','epoch','headsHash'].some(k=>v.state[k]!==c[k]))throw Error('ROOT_STATE_MISMATCH');
   const fence=await canonicalHash([rootStateMessage(v.state),v.proof]);
   if(env.TPW_CI_PROGRESS_REQUIRED==='1')return canonicalHash([fence,await readProgress(env,v.state,fence,pins)]);
   if(env.TPW_CI_MEMBERSHIP_REQUIRED==='1')return canonicalHash([fence,await readMembership(env,v.state,fence,pins)]);
   if(env.TPW_CI_WITNESS_REQUIRED==='1')await readWitnessQuorum(env,v.state,fence,pins);
   return fence;
  })()]);
 }finally{clearTimeout(timer)}
}
