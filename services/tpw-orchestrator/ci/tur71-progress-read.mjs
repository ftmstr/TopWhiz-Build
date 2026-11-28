/** CI only: fixed single rotation, bounded signed root chain, certificate-bound live votes. */
import {canonicalHash} from '../src/canonical.mjs';
import {decode,verify,b64url} from '../src/revision-proofs.mjs';
import {OLD,NEW,pinsFrom,memberHash,verifyJoint} from './tur69-membership-read.mjs';
import {rootStateMessage,validRoot} from './tur65-root-read.mjs';
export const ZERO='0'.repeat(64);
export const liveProgress=v=>['TPW_CI_MEMBERSHIP_PROGRESS_READ_V1',v.id,v.nonce,v.epoch,v.members,v.serial,v.digest,v.fence,v.certHash];
export async function rootPoint(s,proof){return {serial:s.serial,digest:await canonicalHash(rootStateMessage(s)),fence:await canonicalHash([rootStateMessage(s),proof])}}
export async function verifyChain(cert,chain,pins,issuerPin){
 await verifyJoint(cert,pins);
 if(!Array.isArray(chain)||chain.length>2)throw Error('PROGRESS_CHAIN_LENGTH');
 const t=cert.transition,anchor={serial:t.serial,digest:t.digest,fence:t.fence};
 const points=[anchor];let prev=anchor,previousState=null;
 const key=await crypto.subtle.importKey('raw',decode(issuerPin,32),'Ed25519',false,['verify']);
 for(const entry of chain){
  if(!entry||Object.keys(entry).sort().join('|')!=='proof|state'||!validRoot(entry.state))throw Error('PROGRESS_ROOT_SHAPE');
  const s=entry.state;await verify(key,rootStateMessage(s),entry.proof);
  if(s.serial!==prev.serial+1||s.previous!==prev.digest||previousState&&(s.generation<previousState.generation||s.epoch<previousState.epoch))throw Error('PROGRESS_PREDECESSOR');
  prev=await rootPoint(s,entry.proof);points.push(prev);previousState=s;
 }
 return {anchor,tip:prev,points,certHash:await canonicalHash(cert)};
}
async function json(res,limit){if(res.status!==200||!res.headers.get('cache-control')?.includes('no-store'))throw Error('PROGRESS_UNAVAILABLE');const raw=await res.text();if(raw.length>limit)throw Error('PROGRESS_LIMIT');return JSON.parse(raw)}
export async function readProgress(env,state,fence,existingPins){
 const pins=pinsFrom(env);if(pins.some(x=>typeof x!=='string')||new Set([...existingPins,...pins]).size!==13)throw Error('PROGRESS_PINS');
 const nonce=b64url(crypto.getRandomValues(new Uint8Array(32)));
 const cfg=await json(await env.TPW_MEMBERSHIP.fetch(new Request('https://tpw-membership.invalid/config')),16000);
 if(!cfg||Object.keys(cfg).sort().join('|')!=='certificate|chain|digest|epoch|fence|serial'||![0,1].includes(cfg.epoch))throw Error('PROGRESS_CONFIG');
 const {epoch,certificate,chain}=cfg,digest=await canonicalHash(rootStateMessage(state)),members=await memberHash(pins,epoch);
 if(cfg.serial!==state.serial||cfg.digest!==digest||cfg.fence!==fence)throw Error('PROGRESS_ROOT_MISMATCH');
 let certHash=ZERO;
 if(epoch===0){if(certificate!==null||!Array.isArray(chain)||chain.length!==0||state.serial!==1)throw Error('PROGRESS_GENESIS')}
 else{const p=await verifyChain(certificate,chain,pins,env.TPW_ROOT_ISSUER_PIN);if(p.tip.serial!==state.serial||p.tip.digest!==digest||p.tip.fence!==fence)throw Error('PROGRESS_TIP');certHash=p.certHash}
 const results=await Promise.allSettled((epoch===0?OLD:NEW).map(async id=>{
  let timer;try{return await Promise.race([new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error('PROGRESS_TIMEOUT')),2000)}),(async()=>{
   const v=await json(await env['TPW_MEMBER_'+id].fetch(new Request('https://tpw-member.invalid/read?nonce='+nonce)),2048);
   if(!v||Object.keys(v).sort().join('|')!=='certHash|digest|epoch|fence|id|members|nonce|serial|signature'||v.id!==id||v.nonce!==nonce||v.epoch!==epoch||v.members!==members||v.serial!==state.serial||v.digest!==digest||v.fence!==fence||v.certHash!==certHash)throw Error('PROGRESS_VOTE_MISMATCH');
   const key=await crypto.subtle.importKey('raw',decode(pins[id],32),'Ed25519',false,['verify']);await verify(key,liveProgress(v),v.signature);return id;
  })()]);}finally{clearTimeout(timer)}
 }));
 if(results.filter(x=>x.status==='fulfilled').length<3)throw Error('PROGRESS_QUORUM');
 return canonicalHash([epoch,members,certHash,chain]);
}
