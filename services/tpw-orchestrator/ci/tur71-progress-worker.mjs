/** CI-only membership and root progress. Every signing transition first persists a lock. */
import {canonicalBytes,canonicalHash} from '../src/canonical.mjs';
import {b64url,decode} from '../src/revision-proofs.mjs';
import {OLD,NEW,pinsFrom,memberHash,validTransition,transitionMessage,verifyJoint} from './tur69-membership-read.mjs';
import {ZERO,verifyChain,liveProgress} from './tur71-progress-read.mjs';
export default {async fetch(req,env){
 const headers={'Cache-Control':'private, no-store','Content-Type':'application/json'};
 const out=(status,v)=>new Response(v===undefined?null:JSON.stringify(v),{status,headers});
 try{
  const u=new URL(req.url),db=env.TPW_MEMBER_DB,pins=pinsFrom(env),registry=env.TPW_MEMBER_ROLE==='registry';
  if(env.TPW_DB||env.TPW_AUTHORITY_DB||new Set(pins).size!==5)return out(503);
  const table=registry?'config':'member';
  const get=()=>db.prepare('SELECT * FROM '+table+' WHERE singleton=1').first();
  const body=async limit=>{const raw=await req.text();if(raw.length>limit)throw Error('PROGRESS_BODY');return JSON.parse(raw)};
  if(req.method==='POST'&&u.pathname==='/advance'&&!u.search){
   const v=await body(16000);if(!v||Object.keys(v).sort().join('|')!=='certificate|chain')return out(503);
   const p=await verifyChain(v.certificate,v.chain,pins,env.TPW_ROOT_ISSUER_PIN);
   if(p.points.length<2||!registry&&!NEW.includes(Number(env.TPW_MEMBER_ID)))return out(503);
   const row=await get(),tip=p.tip,prev=p.points.at(-2);
   if(row.epoch!==1||row.cert_hash!==p.certHash)return out(503);
   if(row.serial===tip.serial&&row.digest===tip.digest&&row.fence===tip.fence)return out(204);
   if(row.serial!==prev.serial||row.digest!==prev.digest||row.fence!==prev.fence)return out(503);
   const q=await db.prepare('UPDATE '+table+' SET serial=?,digest=?,fence=?,chain=? WHERE singleton=1 AND epoch=1 AND cert_hash=? AND serial=? AND digest=? AND fence=?').bind(tip.serial,tip.digest,tip.fence,JSON.stringify(v.chain),p.certHash,prev.serial,prev.digest,prev.fence).run();
   if(q.meta.changes===1)return out(204);
   const after=await get();return out(after.epoch===1&&after.cert_hash===p.certHash&&after.serial===tip.serial&&after.digest===tip.digest&&after.fence===tip.fence?204:503);
  }
  if(registry){
   if(req.method==='GET'&&u.pathname==='/config'&&!u.search){const r=await get();return out(200,{epoch:r.epoch,certificate:JSON.parse(r.certificate),chain:JSON.parse(r.chain),serial:r.serial,digest:r.digest,fence:r.fence})}
   if(req.method!=='POST'||u.pathname!=='/activate'||u.search)return out(503);
   const cert=await body(12000);await verifyJoint(cert,pins);const t=cert.transition,ch=await canonicalHash(cert);
   const q=await db.prepare('UPDATE config SET epoch=1,certificate=?,cert_hash=? WHERE singleton=1 AND epoch=0 AND serial=? AND digest=? AND fence=?').bind(JSON.stringify(cert),ch,t.serial,t.digest,t.fence).run();
   if(q.meta.changes===1)return out(204);
   const row=await get();return out(row.epoch===1&&row.cert_hash===ch&&row.serial===t.serial&&row.digest===t.digest&&row.fence===t.fence?204:503);
  }
  const id=Number(env.TPW_MEMBER_ID);
  const key=await crypto.subtle.importKey('pkcs8',Uint8Array.from(atob(env.TPW_MEMBER_PRIVATE),x=>x.charCodeAt(0)),'Ed25519',false,['sign']);
  const sign=async msg=>b64url(await crypto.subtle.sign('Ed25519',key,canonicalBytes(msg)));
  if(req.method==='POST'&&u.pathname==='/vote'&&!u.search){
   const t=await body(4096);await validTransition(t,pins);const lock=await canonicalHash(t);
   const q=await db.prepare('UPDATE member SET epoch=1,lock_hash=? WHERE singleton=1 AND epoch=0 AND serial=? AND digest=? AND fence=?').bind(lock,t.serial,t.digest,t.fence).run();
   if(q.meta.changes!==1){const row=await get();if(row.epoch!==1||row.lock_hash!==lock||row.serial!==t.serial||row.digest!==t.digest||row.fence!==t.fence)return out(503)}
   return out(200,{id,signature:await sign(transitionMessage(t,id))});
  }
  if(req.method==='POST'&&u.pathname==='/install'&&!u.search){
   const cert=await body(12000);await verifyJoint(cert,pins);const t=cert.transition,ch=await canonicalHash(cert),lock=await canonicalHash(t);
   if(!NEW.includes(id))return out(503);
   const q=await db.prepare('UPDATE member SET cert_hash=? WHERE singleton=1 AND epoch=1 AND lock_hash=? AND serial=? AND digest=? AND fence=? AND cert_hash=?').bind(ch,lock,t.serial,t.digest,t.fence,ZERO).run();
   if(q.meta.changes===1)return out(204);
   const row=await get();return out(row.epoch===1&&row.cert_hash===ch&&row.lock_hash===lock&&row.serial===t.serial&&row.digest===t.digest&&row.fence===t.fence?204:503);
  }
  const nonce=u.searchParams.get('nonce');
  if(req.method!=='GET'||u.pathname!=='/read'||[...u.searchParams].length!==1||!nonce||decode(nonce,32).length!==32)return out(503);
  const row=await get();
  if(!row||!(row.epoch===0?OLD:NEW).includes(id)||row.epoch===1&&row.cert_hash===ZERO)return out(503);
  const v={id,nonce,epoch:row.epoch,members:await memberHash(pins,row.epoch),serial:row.serial,digest:row.digest,fence:row.fence,certHash:row.cert_hash};
  return out(200,{...v,signature:await sign(liveProgress(v))});
 }catch{return out(503)}
}};
