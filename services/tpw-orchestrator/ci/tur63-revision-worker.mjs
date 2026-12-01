/** CI only: separate signed transition authorization, no content DB binding. */
import checkpointWorker from './tur59-checkpoint-worker.mjs';
import {canonicalHash} from '../src/canonical.mjs';
import {decode,verify} from '../src/revision-proofs.mjs';
const HASH=/^[a-f0-9]{64}$/;
const positive=n=>Number.isSafeInteger(n)&&n>0&&n<Number.MAX_SAFE_INTEGER;
const heads=v=>Array.isArray(v)&&v.length>=1&&v.length<=30&&v.every((p,i)=>Array.isArray(p)&&p.length===2&&p.every(x=>typeof x==='string'&&HASH.test(x))&&(i===0||v[i-1][0]<p[0]));
export const transitionMessage=c=>['TPW_CI_DEVICE_TRANSITION_V1',c.serial,c.generation,c.operation,c.epoch,c.variant,c.previous,c.next,c.before,c.after];
async function advance(request,env){
 if(env.TPW_DB||!env.TPW_TRANSITION_PUBLIC_KEY)throw Error('REVISION_AUTHORITY_BOUNDARY');
 const length=Number(request.headers.get('content-length'));if(length>32768)throw Error('REVISION_COMMAND_LIMIT');
 const raw=await request.text();if(raw.length>32768)throw Error('REVISION_COMMAND_LIMIT');
 const v=JSON.parse(raw),c=v?.command;
 if(!v||Object.keys(v).sort().join('|')!=='command|signature'||!c||Object.keys(c).sort().join('|')!=='after|before|epoch|generation|next|operation|previous|serial|variant'||!positive(c.serial)||!positive(c.generation)||!Number.isSafeInteger(c.epoch)||c.epoch<0||![c.operation,c.variant,c.previous,c.next].every(x=>typeof x==='string'&&HASH.test(x))||c.previous===c.next||!heads(c.before)||!heads(c.after)||c.before.length!==c.after.length)throw Error('REVISION_COMMAND_SHAPE');
 let differences=0;
 for(let i=0;i<c.before.length;i++){const a=c.before[i],b=c.after[i];if(a[0]!==b[0])throw Error('REVISION_VARIANT_SET');if(a[1]!==b[1]){if(a[0]!==c.variant||a[1]!==c.previous||b[1]!==c.next)throw Error('REVISION_PREDECESSOR');differences++}}
 if(differences!==1)throw Error('REVISION_SINGLE_CHANGE');
 const key=await crypto.subtle.importKey('raw',decode(env.TPW_TRANSITION_PUBLIC_KEY,32),'Ed25519',false,['verify']);
 await verify(key,transitionMessage(c),v.signature);
 const before=await canonicalHash(c.before),after=await canonicalHash(c.after);
 // Authority key authorizes the transition; the content Worker separately verifies revision evidence.
 // All state comparisons and serial increment occur in a single SQL CAS.
 const result=await env.TPW_AUTHORITY_DB.prepare('UPDATE checkpoint SET serial=serial+1,heads_hash=? WHERE singleton=1 AND serial=? AND generation=? AND operation=? AND epoch=? AND heads_hash=?').bind(after,c.serial,c.generation,c.operation,c.epoch,before).run();
 if(!result.success||result.meta?.changes!==1)throw Error('REVISION_AUTHORITY_CAS');
}
export default {async fetch(request,env){
 const u=new URL(request.url);
 if(u.pathname!=='/revision')return checkpointWorker.fetch(request,env);
 const headers={'Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff'};
 if(request.method!=='POST'||u.search)return new Response(null,{status:503,headers});
 try{await advance(request,env);return new Response(null,{status:204,headers})}catch{return new Response(null,{status:503,headers})}
}};
