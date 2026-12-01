/** One disposable witness. No content or root database binding. */
import {canonicalHash,canonicalBytes} from '../src/canonical.mjs';
import {decode,verify,b64url} from '../src/revision-proofs.mjs';
import {rootStateMessage,validRoot} from './tur65-root-read.mjs';
import {witnessMessage} from './tur67-witness-read.mjs';
export default {async fetch(request,env){
 const headers={'Cache-Control':'private, no-store','Content-Type':'application/json; charset=utf-8'};
 const deny=()=>new Response(null,{status:503,headers});
 try{
  const u=new URL(request.url),id=Number(env.TPW_WITNESS_ID),db=env.TPW_WITNESS_DB;
  if(env.TPW_DB||env.TPW_AUTHORITY_DB||!Number.isInteger(id)||id<0||id>3)return deny();
  if(request.method==='POST'&&u.pathname==='/advance'&&!u.search){
   const raw=await request.text();if(raw.length>4096)return deny();
   const v=JSON.parse(raw);if(!v||Object.keys(v).sort().join('|')!=='proof|state'||!validRoot(v.state))return deny();
   const s=v.state,key=await crypto.subtle.importKey('raw',decode(env.TPW_ROOT_ISSUER_PIN,32),'Ed25519',false,['verify']);
   await verify(key,rootStateMessage(s),v.proof);
   const digest=await canonicalHash(rootStateMessage(s)),fence=await canonicalHash([rootStateMessage(s),v.proof]);
   let q;
   if(s.serial===1&&s.previous==='0'.repeat(64))q=await db.prepare('INSERT OR IGNORE INTO witness VALUES(1,?,?,?,?,?)').bind(s.serial,s.generation,s.epoch,digest,fence).run();
   else q=await db.prepare('UPDATE witness SET serial=?,generation=?,epoch=?,digest=?,fence=? WHERE singleton=1 AND serial=? AND digest=? AND generation<=? AND epoch<=?').bind(s.serial,s.generation,s.epoch,digest,fence,s.serial-1,s.previous,s.generation,s.epoch).run();
   if(!q.success||q.meta.changes!==1)return deny();
   return new Response(null,{status:204,headers});
  }
  const nonce=u.searchParams.get('nonce');
  if(request.method!=='GET'||u.pathname!=='/read'||[...u.searchParams].length!==1||!nonce||decode(nonce,32).length!==32)return deny();
  const row=await db.prepare('SELECT serial,digest,fence FROM witness WHERE singleton=1').first();
  if(!row)return deny();
  const pk=Uint8Array.from(atob(env.TPW_WITNESS_PRIVATE),x=>x.charCodeAt(0));
  const key=await crypto.subtle.importKey('pkcs8',pk,'Ed25519',false,['sign']);
  const signature=b64url(await crypto.subtle.sign('Ed25519',key,canonicalBytes(witnessMessage(id,nonce,row.serial,row.digest,row.fence))));
  return new Response(JSON.stringify({id,nonce,...row,signature}),{headers});
 }catch{return deny()}
}};
