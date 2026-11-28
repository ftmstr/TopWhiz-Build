/** Kill only a detached, owned disposable process group, never a host/production process. */
import assert from 'node:assert/strict';
import {fork} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {readdirSync,readFileSync,readlinkSync,mkdirSync,realpathSync} from 'node:fs';
import {canonicalHash} from '../src/canonical.mjs';
const delay=ms=>new Promise(r=>setTimeout(r,ms));
const timed=async(p,ms,label)=>{let timer;try{return await Promise.race([p,new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error(label)),ms)})])}finally{clearTimeout(timer)}};
function stat(pid){try{const s=readFileSync('/proc/'+pid+'/stat','utf8'),end=s.lastIndexOf(')'),a=s.slice(end+2).split(' ');return {pid:Number(pid),state:a[0],ppid:Number(a[1]),pgid:Number(a[2])}}catch{return null}}
function group(pgid){return readdirSync('/proc').filter(x=>/^\d+$/.test(x)).map(stat).filter(x=>x&&x.pgid===pgid&&x.state!=='Z')}
function workerd(groupId){return group(groupId).filter(x=>{try{return /\/workerd(?: \(deleted\))?$/.test(readlinkSync('/proc/'+x.pid+'/exe'))}catch{return false}})}
export async function openCrashProcess({options,persist,id}){
 assert.equal(process.platform,'linux');mkdirSync(persist,{recursive:true});persist=realpathSync(persist);
 let child,serial=0,pending=new Map(),gateWait,exitPromise,closed=false;
 const origin='http://127.0.0.1:'+options.port;
 const rpc=(op,params={})=>timed(new Promise((resolve,reject)=>{const n=++serial;pending.set(n,{resolve,reject});child.send({id:n,op,...params},e=>{if(e){pending.delete(n);reject(e)}})}),15000,'CRASH_RPC_TIMEOUT_'+op);
 const boot=async()=>{
  child=fork(fileURLToPath(new URL('./tur73-crash-child.mjs',import.meta.url)),[],{detached:true,stdio:['ignore','ignore','inherit','ipc']});
  const c=child;exitPromise=new Promise(resolve=>c.once('exit',(code,signal)=>{for(const p of pending.values())p.reject(Error('CHILD_EXIT'));pending.clear();resolve({code,signal})}));
  c.on('error',e=>{for(const p of pending.values())p.reject(e);pending.clear()});
  c.on('message',m=>{if(m.event==='gate'){gateWait?.(m.phase);return}const p=pending.get(m.id);if(!p)return;pending.delete(m.id);m.error?p.reject(Error(m.error)):p.resolve(m.result)});
  const ready=await rpc('boot',{options,persist});assert.equal(ready.pid,c.pid);assert.equal(ready.origin,origin);assert.equal(stat(c.pid)?.pgid,c.pid);
  const workers=workerd(c.pid);assert.ok(workers.length>0,'NO_REAL_WORKERD_PID');return {hostPid:c.pid,workerdPids:workers.map(x=>x.pid)};
 };
 const stop=async()=>{
  const pid=child.pid;assert.notEqual(pid,process.pid);assert.equal(stat(pid)?.pgid,pid);
  const workers=workerd(pid);assert.ok(workers.length>0);process.kill(-pid,'SIGKILL');
  const exit=await timed(exitPromise,10000,'CRASH_EXIT_TIMEOUT');assert.equal(exit.signal,'SIGKILL');
  for(let i=0;i<100&&group(pid).length;i++)await delay(50);
  assert.equal(group(pid).length,0,'CRASH_GROUP_STILL_ALIVE');
  await assert.rejects(fetch(origin+'/read',{signal:AbortSignal.timeout(1000)}));
  return {hostPid:pid,workerdPids:workers.map(x=>x.pid),exitSignal:exit.signal,liveGroupMembers:0,portClosed:true};
 };
 const db={prepare(sql){let args=[];const stmt={bind(...v){args=v;return stmt},run(){return rpc('sql',{sql,args,method:'run'})},first(){return rpc('sql',{sql,args,method:'first'})}};return stmt}};
 const close=async()=>{if(closed)return;closed=true;if(!child||child.exitCode!==null||child.signalCode!==null)return;try{await rpc('close');await timed(exitPromise,10000,'GRACEFUL_CLOSE_TIMEOUT')}catch{if(stat(child.pid)?.pgid===child.pid)process.kill(-child.pid,'SIGKILL');await timed(exitPromise,10000,'FORCED_CLOSE_TIMEOUT')}assert.equal(group(child.pid).length,0)};
 try{await boot()}catch(e){await close();throw e}
 return {db,close,cycle:async(phase,request,readRow,duringDead)=>{
  const before=await readRow();const beforePid=child.pid;
  let resolve;const gate=new Promise(r=>{resolve=r});gateWait=resolve;
  await rpc('arm',{phase});
  let resolved=false;
  const response=request().then(v=>{resolved=true;return {returned:true,status:v.status}},e=>({returned:false,error:e.name}));
  assert.equal(await timed(gate,4000,'CRASH_GATE_TIMEOUT_'+phase),phase);gateWait=null;
  assert.equal(resolved,false,'HTTP_RESPONSE_ALREADY_RETURNED');const atGate=await readRow();
  const killed=await stop();assert.equal(killed.hostPid,beforePid);
  const outcome=await timed(response,6000,'CRASH_HTTP_TIMEOUT');assert.equal(outcome.returned,false,'CRASH_HTTP_RESPONSE_DELIVERED');
  await duringDead();
  const restarted=await boot();assert.notEqual(restarted.hostPid,beforePid);assert.ok(restarted.workerdPids.every(x=>!killed.workerdPids.includes(x)));
  const afterRestart=await readRow();assert.deepEqual(afterRestart,atGate);
  return {member:id,phase,before,atGate,afterRestart,beforeHash:await canonicalHash(before),atGateHash:await canonicalHash(atGate),afterRestartHash:await canonicalHash(afterRestart),killed,restarted,httpResponseDelivered:false,persistentStoreReopened:true};
 }};
}
