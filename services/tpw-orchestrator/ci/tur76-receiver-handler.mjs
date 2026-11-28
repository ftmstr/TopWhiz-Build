/** CI-only synthetic byte stream; NOT a media handler or a production route. */
import {canonicalHash} from '../src/canonical.mjs';
import {readRootFence} from './tur65-root-read.mjs';
export const CHUNK=4096;
export async function initialState(serial){
 return {serial,generation:serial,epoch:(serial-1)/2,operation:await canonicalHash(['TPW_CI_RECEIVER_OPERATION_V1',serial]),headsHash:await canonicalHash(['TPW_CI_RECEIVER_HEADS_V1',serial])};
}
const headers={'Cache-Control':'no-store','CDN-Cache-Control':'no-store','X-Content-Type-Options':'nosniff'};
const deny=()=>new Response(null,{status:503,headers});
const bytes=()=>new Uint8Array(CHUNK).fill(0x54);
export async function serveReceiver(request,env){
 const u=new URL(request.url),m=/^\/tpw-ci-receiver\/(before|after|tail-before|tail-after|abort-before|abort-tail)-([1-9][0-9]{0,2})$/.exec(u.pathname);
 if(request.method!=='GET'||u.search)return deny();
 if(u.pathname==='/tpw-ci-receiver/health')return new Response('ready',{headers});
 if(!m||Number(m[2])%2!==1)return deny();
 const mode=m[1],id=mode+'-'+m[2],state=await initialState(Number(m[2]));
 const control=async(kind,stage)=>{
  const res=await env.TPW_RECEIVER_CONTROL.fetch(new Request('https://tpw-receiver.invalid/'+kind+'?case='+id+'&stage='+stage));
  if(res.status!==204)throw Error('RECEIVER_CONTROL_DENIED');
 };
 const event=stage=>control('event',stage).catch(()=>{});
 const gate=stage=>control('gate',stage);
 const signal=()=>{void event('request-signal-abort')};
 request.signal.addEventListener('abort',signal,{once:true});
 if(request.signal.aborted)signal();
 const check=async()=>{await readRootFence(env,state);await event('verified-fence')};
 try{
  if(mode==='before'||mode==='abort-before')await gate('before-check');
  await check();
  if(request.signal.aborted)return deny();
  if(mode==='after'){
   await gate('after-check');
   // Deliberate residual race: no new authorization after the final check.
   return new Response(new Uint8Array(CHUNK*2).fill(0x54),{headers:{...headers,'Content-Type':'application/octet-stream','Content-Length':String(CHUNK*2)}});
  }
  if(mode==='before'||mode==='abort-before')return new Response(bytes(),{headers:{...headers,'Content-Type':'application/octet-stream','Content-Length':String(CHUNK)}});
  let first=true;
  const stream=new ReadableStream({
   async pull(controller){
    try{
     await event('pull');
     if(first){first=false;controller.enqueue(bytes());await event('first-enqueue');return}
     if(mode==='tail-after'){await check();await gate('after-tail-check')}
     else {await gate('before-tail-check');await check()}
     if(request.signal.aborted)throw Error('CLIENT_ABORTED');
     controller.enqueue(bytes());controller.close();await event('stream-close');
    }catch(e){try{controller.error(e)}catch{}await event('stream-error')}
   },
   async cancel(){await event('stream-cancel')}
  },{highWaterMark:0});
  return new Response(stream,{headers:{...headers,'Content-Type':'application/octet-stream','Content-Length':String(CHUNK*2)}});
 }catch{await event('request-denied');return deny()}
}
