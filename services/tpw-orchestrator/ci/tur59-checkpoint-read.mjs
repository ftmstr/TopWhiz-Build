/** TUR59 CI-only guard. Separate checkpoint service; never a production authorization. */
import {canonicalHash} from '../src/canonical.mjs';
import {decode,verify,b64url} from '../src/revision-proofs.mjs';
import {generationMessage} from '../src/news-projection.mjs';
import {readTpwNextDto} from '../src/next-read-dto.mjs';
import {readRootFence} from './tur65-root-read.mjs';
const HASH=/^[a-f0-9]{64}$/;
const safe=n=>Number.isSafeInteger(n)&&n>=0;
export const checkpointMessage=(nonce,c)=>['TPW_CI_CHECKPOINT_CHALLENGE_V1',nonce,c.serial,c.generation,c.operation,c.epoch,c.headsHash,c.generationSignature];
export async function contentState(db){
 const r=await db.prepare('SELECT h.generation,h.operation_id AS operation,o.generation AS receipt_generation,o.previous_op,o.commit_sha,o.manifest_hash,o.evidence_hash,z.epoch FROM tpw_news_projection_head h JOIN tpw_news_projection_ops o ON o.operation_id=h.operation_id CROSS JOIN tpw_revision_authority z WHERE h.singleton=1 AND z.singleton=1').first();
 const q=await db.prepare('SELECT variant_key,revision_hash FROM tpw_revision_heads ORDER BY variant_key LIMIT 31').all();
 if(!r||!safe(r.generation)||r.generation<1||r.generation!==r.receipt_generation||!safe(r.epoch)||!HASH.test(r.operation)||!HASH.test(r.manifest_hash)||!HASH.test(r.evidence_hash)||!/^[a-f0-9]{40}$/.test(r.commit_sha)||(r.generation===1?r.previous_op!==null:!HASH.test(r.previous_op))||q.success!==true||!Array.isArray(q.results)||q.results.length<1||q.results.length>30||q.results.some(x=>!HASH.test(x.variant_key)||!HASH.test(x.revision_hash)))throw Error('CHECKPOINT_CONTENT_SHAPE');
 return {...r,headsHash:await canonicalHash(q.results.map(x=>[x.variant_key,x.revision_hash]))};
}
const shape=c=>c&&Object.keys(c).sort().join('|')==='epoch|generation|generationSignature|headsHash|operation|serial'&&safe(c.serial)&&c.serial>0&&safe(c.generation)&&c.generation>0&&safe(c.epoch)&&HASH.test(c.operation)&&HASH.test(c.headsHash)&&typeof c.generationSignature==='string';
async function checkpoint(env){
 if(new Set([env.TPW_CHECKPOINT_PUBLIC_KEY,env.TPW_SYNC_AUTHORITY_PUBLIC_KEY,env.TPW_SYNC_CI_PUBLIC_KEY,env.TPW_EDITOR_PUBLIC_KEY,env.TPW_LICENSE_PUBLIC_KEY,env.TPW_REVOCATION_PUBLIC_KEY]).size!==6)throw Error('CHECKPOINT_ROLE_SEPARATION');
 const nonce=b64url(crypto.getRandomValues(new Uint8Array(32)));
 const request=new Request('http://127.0.0.1:3119/checkpoint?nonce='+nonce,{method:'GET'});
 let timer;let res;
 try{res=await Promise.race([env.TPW_CHECKPOINT.fetch(request),new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error('CHECKPOINT_TIMEOUT')),5000)})])}finally{clearTimeout(timer)}
 if(res.status!==200||!res.headers.get('cache-control')?.includes('no-store')||!res.headers.get('content-type')?.startsWith('application/json'))throw Error('CHECKPOINT_UNAVAILABLE');
 const text=await res.text();if(text.length>4096)throw Error('CHECKPOINT_LIMIT');
 const v=JSON.parse(text);
 if(!v||Object.keys(v).sort().join('|')!=='checkpoint|nonce|signature'||v.nonce!==nonce||!shape(v.checkpoint))throw Error('CHECKPOINT_ENVELOPE');
 const key=await crypto.subtle.importKey('raw',decode(env.TPW_CHECKPOINT_PUBLIC_KEY,32),'Ed25519',false,['verify']);
 await verify(key,checkpointMessage(nonce,v.checkpoint),v.signature);
 return v.checkpoint;
}
async function match(env,c){
 const s=await contentState(env.TPW_DB);
 if(s.generation!==c.generation||s.operation!==c.operation||s.epoch!==c.epoch||s.headsHash!==c.headsHash)throw Error('CHECKPOINT_STATE_MISMATCH');
 const k=await crypto.subtle.importKey('raw',decode(env.TPW_SYNC_AUTHORITY_PUBLIC_KEY,32),'Ed25519',false,['verify']);
 await verify(k,generationMessage(s.generation,s.previous_op,s.commit_sha,s.manifest_hash,s.operation,s.evidence_hash),c.generationSignature);
 return s;
}
export async function readGuardedDto(env,nowFn,version='1.0'){
 const a=await checkpoint(env),before=await match(env,a);
 const rootBefore=env.TPW_CI_ROOT_REQUIRED==='1'?await readRootFence(env,a):null;
 const dto=await readTpwNextDto(env,nowFn,version);
 const b=await checkpoint(env),after=await match(env,b);
 const rootAfter=env.TPW_CI_ROOT_REQUIRED==='1'?await readRootFence(env,b):null;
 if(rootBefore!==rootAfter)throw Error('ROOT_CHANGED');
 if(JSON.stringify(a)!==JSON.stringify(b)||JSON.stringify(before)!==JSON.stringify(after)||dto.generation!==a.generation)throw Error('CHECKPOINT_CHANGED');
 return dto;
}
