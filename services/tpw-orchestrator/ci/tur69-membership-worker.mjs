/** Separate disposable membership registry or witness Worker. */
import {canonicalBytes,canonicalHash} from '../src/canonical.mjs';
import {b64url,decode} from '../src/revision-proofs.mjs';
import {OLD,NEW,pinsFrom,memberHash,validTransition,transitionMessage,verifyJoint,liveMessage} from './tur69-membership-read.mjs';
export default {async fetch(req,env){
 const headers={'Cache-Control':'private, no-store','Content-Type':'application/json'};
 const out=(status,v)=>new Response(v===undefined?null:JSON.stringify(v),{status,headers});
 try{
  const u=new URL(req.url),db=env.TPW_MEMBER_DB,pins=pinsFrom(env);
  if(env.TPW_DB||env.TPW_AUTHORITY_DB||new Set(pins).size!==5)return out(503);
  if(env.TPW_MEMBER_ROLE==='registry'){
   if(req.method==='GET'&&u.pathname==='/config'&&!u.search){const row=await db.prepare('SELECT epoch,certificate FROM config WHERE singleton=1').first();return out(200,{epoch:row.epoch,certificate:JSON.parse(row.certificate)})}
   if(req.method!=='POST'||u.pathname!=='/activate'||u.search)return out(503);
   const raw=await req.text();if(raw.length>12000)return out(503);const cert=JSON.parse(raw);await verifyJoint(cert,pins);
   const t=cert.transition,q=await db.prepare('UPDATE config SET epoch=1,certificate=? WHERE singleton=1 AND epoch=0 AND serial=? AND digest=? AND fence=?').bind(JSON.stringify(cert),t.serial,t.digest,t.fence).run();return out(q.meta.changes===1?204:503);
  }
  const id=Number(env.TPW_MEMBER_ID);
  const key=await crypto.subtle.importKey('pkcs8',Uint8Array.from(atob(env.TPW_MEMBER_PRIVATE),x=>x.charCodeAt(0)),'Ed25519',false,['sign']);
  const sign=async msg=>b64url(await crypto.subtle.sign('Ed25519',key,canonicalBytes(msg)));
  if(req.method==='POST'&&u.pathname==='/vote'&&!u.search){
   const raw=await req.text();if(raw.length>4096)return out(503);const t=JSON.parse(raw);await validTransition(t,pins);
   const lock=await canonicalHash(t),q=await db.prepare('UPDATE member SET epoch=1,lock_hash=? WHERE singleton=1 AND epoch=0 AND serial=? AND digest=? AND fence=?').bind(lock,t.serial,t.digest,t.fence).run();
   if(q.meta.changes!==1)return out(503);return out(200,{id,signature:await sign(transitionMessage(t,id))});
  }
  const nonce=u.searchParams.get('nonce');
  if(req.method!=='GET'||u.pathname!=='/read'||[...u.searchParams].length!==1||!nonce||decode(nonce,32).length!==32)return out(503);
  const row=await db.prepare('SELECT epoch,serial,digest,fence FROM member WHERE singleton=1').first();
  if(!row||!(row.epoch===0?OLD:NEW).includes(id))return out(503);
  const v={id,nonce,epoch:row.epoch,members:await memberHash(pins,row.epoch),serial:row.serial,digest:row.digest,fence:row.fence};
  return out(200,{...v,signature:await sign(liveMessage(v))});
 }catch{return out(503)}
}};
