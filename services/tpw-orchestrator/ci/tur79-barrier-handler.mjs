/** CI synthetic source. Local terminal is not receiver delivery. */
export const CHUNK=4096;
const headers={'Cache-Control':'no-store','Content-Type':'application/octet-stream','X-Content-Type-Options':'nosniff'};
const deny=()=>new Response(null,{status:503,headers});
export async function serveBarrier(req,env){
 const u=new URL(req.url);if(req.method!=='GET'||u.search)return deny();if(u.pathname==='/tpw-ci-barrier/health')return new Response('ready');
 const m=/^\/tpw-ci-barrier\/(drain|buffer|disconnect)-([a-f0-9]{16})$/.exec(u.pathname);if(!m)return deny();
 const mode=m[1],id=mode+'-'+m[2];
 const call=async stage=>{const res=await env.TPW_RECEIVER_CONTROL.fetch(new Request('https://tpw-receiver.invalid/event?case='+id+'&stage='+stage));return res.status===204};
 const gate=async()=>{const res=await env.TPW_RECEIVER_CONTROL.fetch(new Request('https://tpw-receiver.invalid/gate?case='+id+'&stage=tail'));if(res.status!==204)throw Error('gate denied')};
 if(!await call('admit'))return deny();
 req.signal.addEventListener('abort',()=>{void call('request-signal-abort')},{once:true});
 let first=true;
 return new Response(new ReadableStream({async pull(c){
  try{
   if(first){first=false;c.enqueue(new Uint8Array(CHUNK).fill(0x54));return}
   await gate();
   if(mode==='buffer'){
    // Last source enqueue then local release; no transport-delivery assertion.
    c.enqueue(new Uint8Array(CHUNK).fill(0x54));
    if(!await call('terminal'))throw Error('local terminal denied');c.close();return;
   }
   if(!await call('check')){await call('terminal');throw Error('revoked')}
   c.enqueue(new Uint8Array(CHUNK).fill(0x54));await call('terminal');c.close();
  }catch(e){try{c.error(e)}catch{}await call('stream-error')}
 },async cancel(){await call('stream-cancel')}},{highWaterMark:0}),{headers:{...headers,'Content-Length':String(CHUNK*2)}});
}
