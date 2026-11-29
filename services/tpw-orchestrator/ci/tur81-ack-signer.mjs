/** Local CI-only isolated process; this is not independent production IAM. */
import assert from 'node:assert/strict';
import {fork} from 'node:child_process';
import {generateKeyPairSync,sign} from 'node:crypto';
import {fileURLToPath} from 'node:url';
import {canonicalBytes} from '../src/canonical.mjs';
const pin=k=>k.publicKey.export({type:'spki',format:'der'}).subarray(-32).toString('base64url');
if(process.argv[2]==='--ci-ack-child'){
 assert.equal(process.env.CI,'true');assert.equal(process.env.TUR65_DISPOSABLE_PG16,'1');assert.ok(process.send);
 const key=generateKeyPairSync('ed25519');
 process.on('message',msg=>{
  if(!msg||!Number.isSafeInteger(msg.seq)||!Array.isArray(msg.message)||msg.message.length!==7||msg.message[0]!=='TPW_CI_RECEIVER_APP_ACK_V1')return;
  process.send({seq:msg.seq,signature:sign(null,canonicalBytes(msg.message),key.privateKey).toString('base64url')});
 });
 process.on('disconnect',()=>process.exit(0));
 process.send({ready:true,pid:process.pid,pin:pin(key)});
}
export async function startSigner(){
 assert.equal(process.env.CI,'true');assert.equal(process.env.TUR65_DISPOSABLE_PG16,'1');
 const child=fork(fileURLToPath(import.meta.url),['--ci-ack-child'],{stdio:['ignore','inherit','inherit','ipc'],env:{CI:'true',TUR65_DISPOSABLE_PG16:'1',PATH:process.env.PATH}});
 let seq=0,dead=false;const pending=new Map();
 let readyResolve,readyReject;const ready=new Promise((resolve,reject)=>{readyResolve=resolve;readyReject=reject});
 const exited=new Promise(resolve=>child.once('exit',(code,signal)=>{dead=true;for(const p of pending.values()){clearTimeout(p.timer);p.reject(Error('CI_SIGNER_EXIT'))}pending.clear();readyReject(Error('CI_SIGNER_EXIT'));resolve({code,signal})}));
 child.once('error',readyReject);
 child.on('message',m=>{
  if(m.ready){readyResolve(m);return}
  const p=pending.get(m.seq);if(!p)return;pending.delete(m.seq);clearTimeout(p.timer);p.resolve(m.signature);
 });
 let timer;
 try{
  const identity=await Promise.race([ready,new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error('SIGNER_READY_TIMEOUT')),5000)})]);
  assert.equal(identity.pid,child.pid);assert.notEqual(identity.pid,process.pid);assert.match(identity.pin,/^[A-Za-z0-9_-]{43}$/);
  return {pin:identity.pin,pid:identity.pid,sign:message=>new Promise((resolve,reject)=>{
   assert.equal(dead,false);const n=++seq;const timer=setTimeout(()=>{pending.delete(n);reject(Error('SIGNER_IPC_TIMEOUT'))},5000);
   pending.set(n,{resolve,reject,timer});child.send({seq:n,message},e=>{if(e&&pending.has(n)){pending.delete(n);clearTimeout(timer);reject(e)}});
  }),close:async()=>{if(child.connected)child.disconnect();const timeout=setTimeout(()=>{if(!dead)child.kill('SIGKILL')},5000);try{const x=await exited;assert.deepEqual(x,{code:0,signal:null});return x}finally{clearTimeout(timeout)}}};
 }catch(e){child.kill();await exited;throw e}finally{clearTimeout(timer)}
}
