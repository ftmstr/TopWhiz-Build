/** Separate local authority Worker: only nonce-bound reads; no public mutation route. */
import {canonicalBytes} from '../src/canonical.mjs';
import {b64url,decode} from '../src/revision-proofs.mjs';
import {checkpointMessage} from './tur59-checkpoint-read.mjs';
export default {async fetch(request,env){
 const headers={'Cache-Control':'private, no-store','Content-Type':'application/json; charset=utf-8','X-Content-Type-Options':'nosniff'};
 const deny=()=>new Response(null,{status:503,headers});
 try{
  const u=new URL(request.url),nonce=u.searchParams.get('nonce');
  if(request.method!=='GET'||u.pathname!=='/checkpoint'||[...u.searchParams].length!==1||!nonce||decode(nonce,32).length!==32)return deny();
  const c=await env.TPW_AUTHORITY_DB.prepare('SELECT serial,generation,operation,epoch,heads_hash AS headsHash,generation_signature AS generationSignature FROM checkpoint WHERE singleton=1').first();
  if(!c)return deny();
  const pk=Uint8Array.from(atob(env.TPW_CHECKPOINT_PRIVATE_PKCS8),x=>x.charCodeAt(0));
  const key=await crypto.subtle.importKey('pkcs8',pk,'Ed25519',false,['sign']);
  const signature=b64url(await crypto.subtle.sign('Ed25519',key,canonicalBytes(checkpointMessage(nonce,c))));
  return new Response(JSON.stringify({nonce,checkpoint:c,signature}),{headers});
 }catch{return deny()}
}};
