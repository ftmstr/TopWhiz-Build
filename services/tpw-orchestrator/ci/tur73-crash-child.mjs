/** Disposable Linux child: receives ephemeral CI keys only over IPC, never logs them. */
import {createRequire} from 'node:module';
import assert from 'node:assert/strict';
const req=createRequire(new URL('../../../apps/web/package.json',import.meta.url));
const {Miniflare,convertV4MiniflareOptions,Response:LocalResponse}=createRequire(req.resolve('wrangler'))('miniflare');
const Resp=LocalResponse??Response;let mf,db,armed=null;
process.on('message',async m=>{
 try{
  let result;
  if(m.op==='boot'){
   const options=m.options;const worker=options.workers[0];
   worker.outboundService=async()=>new Resp(null,{status:403});
   worker.serviceBindings={TPW_CRASH_GATE:async req=>{
    const u=new URL(req.url);assert.equal(u.origin,'https://tpw-crash.invalid');
    if(armed===u.pathname.slice(1)){const phase=armed;armed=null;process.send({event:'gate',phase});await new Promise(()=>{});}
    return new Resp(null,{status:204});
   }};
   mf=new Miniflare({...convertV4MiniflareOptions(options),resourcePersistencePath:m.persist});const ready=await mf.ready;
   const b=await mf.getBindings();assert.equal(b.TPW_DB,undefined);assert.equal(b.TPW_AUTHORITY_DB,undefined);
   db=b.TPW_MEMBER_DB;result={origin:ready.origin,pid:process.pid};
  }else if(m.op==='arm'){assert.equal(armed,null);armed=m.phase;result=true}
  else if(m.op==='sql'){assert.ok(['run','first'].includes(m.method));let q=db.prepare(m.sql);if(m.args.length)q=q.bind(...m.args);result=await q[m.method]()}
  else if(m.op==='close'){await mf.dispose();process.send({id:m.id,result:true},()=>process.exit(0));return}
  else throw Error('UNKNOWN_CHILD_OP');
  process.send({id:m.id,result});
 }catch(e){process.send({id:m.id,error:String(e.message||e)})}
});
