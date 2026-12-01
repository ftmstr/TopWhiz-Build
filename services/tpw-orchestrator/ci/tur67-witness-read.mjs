/** CI-only witness read. Fixed membership and 3 of 4 distinct pinned signatures. */
import {decode,verify,b64url} from '../src/revision-proofs.mjs';
export const witnessMessage=(id,nonce,serial,digest,fence)=>['TPW_CI_WITNESS_READ_V1',id,nonce,serial,digest,fence];
const HASH=/^[a-f0-9]{64}$/;
export async function readWitnessQuorum(env,state,fence,existingPins){
 const pins=Array.from({length:4},(_,i)=>env['TPW_WITNESS_PIN_'+i]);
 if(new Set([...existingPins,...pins]).size!==12||pins.some(p=>typeof p!=='string'))throw Error('WITNESS_PIN_SEPARATION');
 const nonce=b64url(crypto.getRandomValues(new Uint8Array(32)));
 const settled=await Promise.allSettled(pins.map(async(pin,id)=>{
  let timer;
  try{return await Promise.race([new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error('WITNESS_TIMEOUT')),2000)}),(async()=>{
   const res=await env['TPW_WITNESS_'+id].fetch(new Request('https://tpw-witness.invalid/read?nonce='+nonce));
   if(res.status!==200||!res.headers.get('cache-control')?.includes('no-store'))throw Error('WITNESS_UNAVAILABLE');
   const raw=await res.text();if(raw.length>2048)throw Error('WITNESS_LIMIT');
   const v=JSON.parse(raw);
   if(!v||Object.keys(v).sort().join('|')!=='digest|fence|id|nonce|serial|signature'||v.id!==id||v.nonce!==nonce||v.serial!==state.serial||v.fence!==fence||!HASH.test(v.digest))throw Error('WITNESS_STATE_MISMATCH');
   const key=await crypto.subtle.importKey('raw',decode(pin,32),'Ed25519',false,['verify']);
   await verify(key,witnessMessage(id,nonce,v.serial,v.digest,v.fence),v.signature);
   return id;
  })()]);}finally{clearTimeout(timer)}
 }));
 if(settled.filter(x=>x.status==='fulfilled').length<3)throw Error('WITNESS_QUORUM');
}
