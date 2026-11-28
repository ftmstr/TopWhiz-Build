/** Disposable real PG16 fixture. Separate login sessions; root administrator remains trusted. */
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {generateKeyPairSync,randomBytes,sign,verify} from 'node:crypto';
import {join} from 'node:path';
import {canonicalBytes,canonicalHash} from '../src/canonical.mjs';
import {rootStateMessage,rootChallengeMessage,validRoot} from './tur65-root-read.mjs';
const keyPin=k=>k.publicKey.export({type:'spki',format:'der'}).subarray(-32).toString('base64url');
const proof=(message,key)=>sign(null,canonicalBytes(message),key.privateKey).toString('base64url');
const stateDigest=s=>canonicalHash(rootStateMessage(s));
const shape=(serial,c,previous)=>({serial,generation:c.generation,operation:c.operation,epoch:c.epoch,headsHash:c.headsHash,previous});
export async function openRootAuthority({root,Resp,existingPins}){
 const raw=process.env.TUR65_DATABASE_URL||'',u=new URL(raw);
 assert.equal(process.env.CI,'true');assert.equal(process.env.TUR65_DISPOSABLE_PG16,'1');
 assert.equal(u.protocol,'postgresql:');assert.equal(u.hostname,'127.0.0.1');assert.equal(u.port,'5432');assert.equal(u.pathname,'/topwhiz_test');assert.equal(u.username,'topwhiz_test');assert.equal(u.search+u.hash,'');
 const pg=createRequire(join(root,'services/prices-worker/package.json'))('pg');
 const names=['owner','writer','reader','content'].map(x=>'tw65_'+x+'_'+randomBytes(5).toString('hex'));
 const passwords=names.map(()=>randomBytes(20).toString('hex')),schema='tw65_'+randomBytes(5).toString('hex');
 const issuer=generateKeyPairSync('ed25519'),readerKey=generateKeyPairSync('ed25519'),wrong=generateKeyPairSync('ed25519');
 assert.equal(new Set([...existingPins,keyPin(issuer),keyPin(readerKey)]).size,8);
 const rootClient=new pg.Client({connectionString:raw,statement_timeout:5000,connectionTimeoutMillis:5000});
 const clients=[],created=[];let schemaCreated=false,closed=false,mode='normal',last,initialRow;
 const counts={rootCalls:0,readerQueries:0};const acl=[];
 const close=async()=>{if(closed)return;closed=true;try{for(const c of clients)await c.end();if(schemaCreated)await rootClient.query('DROP SCHEMA '+schema+' CASCADE');for(const n of created.reverse())await rootClient.query('DROP ROLE '+n)}finally{await rootClient.end()}};
 try{
  await rootClient.connect();
  const version=Number((await rootClient.query("SELECT current_setting('server_version_num') AS n")).rows[0].n);assert.ok(version>=160000&&version<170000);
  for(let i=0;i<names.length;i++){await rootClient.query("CREATE ROLE "+names[i]+" LOGIN PASSWORD '"+passwords[i]+"' NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOINHERIT");created.push(names[i])}
  await rootClient.query('CREATE SCHEMA '+schema+' AUTHORIZATION '+names[0]);schemaCreated=true;
  for(let i=0;i<names.length;i++){
   const url=new URL(raw);url.username=names[i];url.password=passwords[i];const c=new pg.Client({connectionString:url.href,statement_timeout:5000,connectionTimeoutMillis:5000});await c.connect();clients.push(c);
   const who=(await c.query("SELECT session_user AS login,current_user AS effective,pg_backend_pid() AS pid,rolsuper,rolcreaterole,rolcreatedb,rolreplication FROM pg_roles WHERE rolname=session_user")).rows[0];
   assert.equal(who.login,names[i]);assert.equal(who.effective,names[i]);for(const k of ['rolsuper','rolcreaterole','rolcreatedb','rolreplication'])assert.equal(who[k],false);
   acl.push({role:['owner','writer','reader','content'][i],pid:who.pid,restricted:true});
  }
  assert.equal(new Set(acl.map(x=>x.pid)).size,4);
  const [owner,writer,reader,contentAdmin]=clients,t=schema+'.checkpoint',fn=schema+'.advance_root';
  await owner.query('REVOKE ALL ON SCHEMA '+schema+' FROM PUBLIC');
  await owner.query('CREATE TABLE '+t+'(singleton integer PRIMARY KEY CHECK(singleton=1),serial bigint NOT NULL CHECK(serial>0),generation bigint NOT NULL CHECK(generation>0),epoch bigint NOT NULL CHECK(epoch>=0),digest text NOT NULL CHECK(length(digest)=64),payload jsonb NOT NULL,proof text NOT NULL)');
  await owner.query('REVOKE ALL ON '+t+' FROM PUBLIC');
  await owner.query(`CREATE FUNCTION ${fn}(expected bigint,prior text,nserial bigint,ngeneration bigint,nepoch bigint,ndigest text,npayload jsonb,nproof text) RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $f$ BEGIN UPDATE ${t} SET serial=nserial,generation=ngeneration,epoch=nepoch,digest=ndigest,payload=npayload,proof=nproof WHERE singleton=1 AND serial=expected AND digest=prior AND nserial=serial+1 AND ngeneration>=generation AND nepoch>=epoch AND (npayload->>'previous')=digest AND (npayload->>'serial')::bigint=nserial AND (npayload->>'generation')::bigint=ngeneration AND (npayload->>'epoch')::bigint=nepoch; RETURN FOUND; END; $f/** Disposable real PG16 fixture. Separate login sessions; root administrator remains trusted. */
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {generateKeyPairSync,randomBytes,sign,verify} from 'node:crypto';
import {join} from 'node:path';
import {canonicalBytes,canonicalHash} from '../src/canonical.mjs';
import {rootStateMessage,rootChallengeMessage,validRoot} from './tur65-root-read.mjs';
const keyPin=k=>k.publicKey.export({type:'spki',format:'der'}).subarray(-32).toString('base64url');
const proof=(message,key)=>sign(null,canonicalBytes(message),key.privateKey).toString('base64url');
const stateDigest=s=>canonicalHash(rootStateMessage(s));
const shape=(serial,c,previous)=>({serial,generation:c.generation,operation:c.operation,epoch:c.epoch,headsHash:c.headsHash,previous});
export async function openRootAuthority({root,Resp,existingPins}){
 const raw=process.env.TUR65_DATABASE_URL||'',u=new URL(raw);
 assert.equal(process.env.CI,'true');assert.equal(process.env.TUR65_DISPOSABLE_PG16,'1');
 assert.equal(u.protocol,'postgresql:');assert.equal(u.hostname,'127.0.0.1');assert.equal(u.port,'5432');assert.equal(u.pathname,'/topwhiz_test');assert.equal(u.username,'topwhiz_test');assert.equal(u.search+u.hash,'');
 const pg=createRequire(join(root,'services/prices-worker/package.json'))('pg');
 const names=['owner','writer','reader','content'].map(x=>'tw65_'+x+'_'+randomBytes(5).toString('hex'));
 const passwords=names.map(()=>randomBytes(20).toString('hex')),schema='tw65_'+randomBytes(5).toString('hex');
 const issuer=generateKeyPairSync('ed25519'),readerKey=generateKeyPairSync('ed25519'),wrong=generateKeyPairSync('ed25519');
 assert.equal(new Set([...existingPins,keyPin(issuer),keyPin(readerKey)]).size,8);
 const rootClient=new pg.Client({connectionString:raw,statement_timeout:5000,connectionTimeoutMillis:5000});
 const clients=[],created=[];let schemaCreated=false,closed=false,mode='normal',last,initialRow;
 const counts={rootCalls:0,readerQueries:0};const acl=[];
 const close=async()=>{if(closed)return;closed=true;try{for(const c of clients)await c.end();if(schemaCreated)await rootClient.query('DROP SCHEMA '+schema+' CASCADE');for(const n of created.reverse())await rootClient.query('DROP ROLE '+n)}finally{await rootClient.end()}};
 try{
  await rootClient.connect();
  const version=Number((await rootClient.query("SELECT current_setting('server_version_num') AS n")).rows[0].n);assert.ok(version>=160000&&version<170000);
  for(let i=0;i<names.length;i++){await rootClient.query("CREATE ROLE "+names[i]+" LOGIN PASSWORD '"+passwords[i]+"' NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOINHERIT");created.push(names[i])}
  await rootClient.query('CREATE SCHEMA '+schema+' AUTHORIZATION '+names[0]);schemaCreated=true;
  for(let i=0;i<names.length;i++){
   const url=new URL(raw);url.username=names[i];url.password=passwords[i];const c=new pg.Client({connectionString:url.href,statement_timeout:5000,connectionTimeoutMillis:5000});await c.connect();clients.push(c);
   const who=(await c.query("SELECT session_user AS login,current_user AS effective,pg_backend_pid() AS pid,rolsuper,rolcreaterole,rolcreatedb,rolreplication FROM pg_roles WHERE rolname=session_user")).rows[0];
   assert.equal(who.login,names[i]);assert.equal(who.effective,names[i]);for(const k of ['rolsuper','rolcreaterole','rolcreatedb','rolreplication'])assert.equal(who[k],false);
   acl.push({role:['owner','writer','reader','content'][i],pid:who.pid,restricted:true});
  }
  assert.equal(new Set(acl.map(x=>x.pid)).size,4);
  const [owner,writer,reader,contentAdmin]=clients,t=schema+'.checkpoint',fn=schema+'.advance_root';
  await owner.query('REVOKE ALL ON SCHEMA '+schema+' FROM PUBLIC');
  await owner.query('CREATE TABLE '+t+'(singleton integer PRIMARY KEY CHECK(singleton=1),serial bigint NOT NULL CHECK(serial>0),generation bigint NOT NULL CHECK(generation>0),epoch bigint NOT NULL CHECK(epoch>=0),digest text NOT NULL CHECK(length(digest)=64),payload jsonb NOT NULL,proof text NOT NULL)');
  await owner.query('REVOKE ALL ON '+t+' FROM PUBLIC');
);
  const sig=fn+'(bigint,text,bigint,bigint,bigint,text,jsonb,text)';
  await owner.query('REVOKE ALL ON FUNCTION '+sig+' FROM PUBLIC');
  await owner.query('GRANT USAGE ON SCHEMA '+schema+' TO '+names[1]+','+names[2]+','+names[3]);
  await owner.query('GRANT EXECUTE ON FUNCTION '+sig+' TO '+names[1]);
  await owner.query('GRANT SELECT ON '+t+' TO '+names[2]);
  const call='SELECT '+fn+'($1,$2,$3,$4,$5,$6,$7,$8) AS ok';
  const denied=async(label,promise)=>{await assert.rejects(promise,e=>e.code==='42501');acl.push({case:label,sqlstate:'42501'})};
  const record=async(c,s,k=issuer)=>{assert.ok(validRoot(s));return {serial:s.serial,generation:s.generation,epoch:s.epoch,digest:await stateDigest(s),payload:s,proof:proof(rootStateMessage(s),k)}};
  const values=row=>[row.serial,row.generation,row.epoch,row.digest,JSON.stringify(row.payload),row.proof];
  const put=async(c,row)=>c.query('UPDATE '+t+' SET serial=$1,generation=$2,epoch=$3,digest=$4,payload=$5,proof=$6 WHERE singleton=1',values(row));
  const get=async()=>{counts.readerQueries++;const q=await reader.query('SELECT * FROM '+t+' WHERE singleton=1');assert.equal(q.rowCount,1);return q.rows[0]};
  const initialize=async c=>{
   const row=await record(null,shape(1,c,'0'.repeat(64)));
   await owner.query('INSERT INTO '+t+' VALUES(1,$1,$2,$3,$4,$5,$6)',values(row));initialRow=await get();
   const args=[1,row.digest,2,2,0,row.digest,JSON.stringify(row.payload),row.proof];
   await denied('content-direct-update',contentAdmin.query('UPDATE '+t+' SET serial=0'));
   await denied('content-select',contentAdmin.query('SELECT * FROM '+t));
   await denied('content-function',contentAdmin.query(call,args));
   await denied('reader-update',reader.query('UPDATE '+t+' SET serial=0'));
   await denied('reader-function',reader.query(call,args));
   await denied('writer-direct-update',writer.query('UPDATE '+t+' SET serial=0'));
   await denied('writer-select',writer.query('SELECT * FROM '+t));
   await denied('writer-set-owner',writer.query('SET ROLE '+names[0]));
   await denied('content-create-schema-object',contentAdmin.query('CREATE TABLE '+schema+'.shadow(x int)'));
   console.log('PASS TUR65 PG16 restricted logins and SECDEF ACL '+JSON.stringify({version,denials:acl.filter(x=>x.sqlstate).length}));
  };
  const make=async(previous,c,k=issuer)=>record(null,shape(Number(previous.serial)+1,c,previous.digest),k);
  const publish=async(previous,row,client=writer)=>{
   if(!verify(null,canonicalBytes(rootStateMessage(row.payload)),issuer.publicKey,Buffer.from(row.proof,'base64url')))return false;
   assert.equal(await stateDigest(row.payload),row.digest);
   return (await client.query(call,[previous.serial,previous.digest,...values(row)])).rows[0].ok;
  };
  const race=async(previous,row)=>{
   const url=new URL(raw);url.username=names[1];url.password=passwords[1];const second=new pg.Client({connectionString:url.href,statement_timeout:5000,connectionTimeoutMillis:5000});await second.connect();
   try{return await Promise.all([publish(previous,row),publish(previous,row,second)])}finally{await second.end()}
  };
  const forward=async req=>{
   counts.rootCalls++;
   try{
    const url=new URL(req.url),nonce=url.searchParams.get('nonce');
    if(req.method!=='GET'||url.origin!=='https://tpw-root.invalid'||url.pathname!=='/checkpoint'||[...url.searchParams].length!==1||!/^[A-Za-z0-9_-]{43}$/.test(nonce||'')||mode==='unavailable')return new Resp(null,{status:503});
    const row=mode==='stale-state'?initialRow:await get();
    const state=row.payload;if(!validRoot(state)||await stateDigest(state)!==row.digest||Number(row.serial)!==state.serial||Number(row.generation)!==state.generation||Number(row.epoch)!==state.epoch)throw Error('ROOT_ROW_MISMATCH');
    let p=row.proof;if(mode==='wrong-issuer')p=proof(rootStateMessage(state),wrong);
    let body=JSON.stringify({nonce,state,proof:p,signature:proof(rootChallengeMessage(nonce,state,p),mode==='wrong-reader'?wrong:readerKey)});
    if(mode==='replay'){assert.ok(last);body=last}else if(mode==='normal')last=body;
    return new Resp(body,{headers:{'Cache-Control':'private, no-store','Content-Type':'application/json; charset=utf-8'}});
   }catch{return new Resp(null,{status:503})}
  };
  return {bindings:{TPW_CI_ROOT_REQUIRED:'1',TPW_ROOT_ISSUER_PIN:keyPin(issuer),TPW_ROOT_READER_PIN:keyPin(readerKey)},initialize,get,make,publish,race,forward,mode:m=>{mode=m},wrong,ownerRestore:row=>put(owner,row),superRestore:row=>put(rootClient,row),counts,acl,version,close};
 }catch(e){await close();throw e}
}
export async function testRootAuthority({rootAuthority:p,db,adb,seed,state,init,old,snapshot,restore,advance,checked}){
 const cases=[];const pass=n=>{cases.push(n);console.log('PASS TUR65 '+n)};
 const arow=()=>adb.prepare('SELECT * FROM checkpoint WHERE singleton=1').first();
 const arestore=async r=>{await adb.prepare('UPDATE checkpoint SET serial=?,generation=?,operation=?,epoch=?,heads_hash=?,generation_signature=? WHERE singleton=1').bind(r.serial,r.generation,r.operation,r.epoch,r.heads_hash,r.generation_signature).run();assert.deepEqual(await arow(),r)};
 const oldAuthority=await arow(),oldRoot=await p.get();assert.equal(Number(oldRoot.serial),1);
 for(const mode of ['replay','wrong-issuer','wrong-reader','unavailable']){p.mode(mode);try{await checked(503);pass('root-'+mode)}finally{p.mode('normal')}await checked()}
 await seed.advance();const newer=await state();assert.equal(newer.generation,3);assert.equal((await advance(1,newer)).meta.changes,1);
 await checked(503);pass('uncheckpointed-root-empty503');
 const next=await p.make(oldRoot,newer),bad=await p.make(oldRoot,newer,p.wrong);
 assert.equal(await p.publish(oldRoot,bad),false);pass('wrong-transition-issuer');
 const race=await p.race(oldRoot,next);assert.deepEqual(race.sort(),[false,true]);pass('concurrent-pg16-cas');
 const currentRoot=await p.get();assert.equal(Number(currentRoot.serial),2);assert.equal(currentRoot.digest,next.digest);
 assert.match(await checked(),/data-generation="3"/);pass('root-monotonic-advance');
 assert.equal(await p.publish(oldRoot,next),false);pass('stale-signed-root-cas');
 p.mode('stale-state');try{await checked(503);pass('fresh-nonce-stale-signed-root')}finally{p.mode('normal')}await checked();
 const current=await snapshot(db),currentAuthority=await arow();
 try{await restore(db,old);await arestore(oldAuthority);await checked(503);await checked(503,'/tpw-ci-interactive/en?news=CURRENT');pass('double-d1-rollback-root-current')}finally{await restore(db,current);await arestore(currentAuthority)}await checked();
 await seed.revoke();const revoked=await state();assert.equal(revoked.epoch,1);assert.equal((await advance(2,revoked)).meta.changes,1);
 const r3=await p.make(currentRoot,revoked);assert.equal(await p.publish(currentRoot,r3),true);const revokedRoot=await p.get(),revokedAuthority=await arow(),revokedSnapshot=await snapshot(db);
 await checked(503);pass('root-revocation-empty503');
 try{
  await restore(db,old);await arestore(oldAuthority);await checked(503);pass('double-d1-epoch-rollback-root-current');
  await p.ownerRestore(oldRoot);assert.deepEqual(await p.get(),oldRoot);assert.match(await checked(),/data-generation="2"/);console.log('BLOCKED TUR65 ROOT_OWNER_CO_ROLLBACK_HTTP200');
  await p.ownerRestore(revokedRoot);await checked(503);
  await p.superRestore(oldRoot);assert.deepEqual(await p.get(),oldRoot);assert.match(await checked(),/data-generation="2"/);console.log('BLOCKED TUR65 ROOT_SUPERUSER_CO_ROLLBACK_HTTP200');
 }finally{await restore(db,revokedSnapshot);await arestore(revokedAuthority);await p.superRestore(revokedRoot)}
 await checked(503);pass('revoked-triple-state-restore');
 assert.equal(cases.length,14);
 return {scope:'CI_ONLY_REAL_PG16_SEPARATE_LOGIN_ROOT',pgVersion:p.version,acl:p.acl,cases,rootCounts:p.counts,oldRootDigest:oldRoot.digest,currentRootDigest:currentRoot.digest,revokedRootDigest:revokedRoot.digest,oldSnapshotHash:old.hash,currentSnapshotHash:current.hash,revokedSnapshotHash:revokedSnapshot.hash,rootSerials:[1,2,3],rootOwnerRollback:'BLOCKED_CO_ROLLBACK_HTTP200',rootSuperuserRollback:'BLOCKED_CO_ROLLBACK_HTTP200',rootIssuerTrust:'CI_HOST_EPHEMERAL_KEYS',rootSqlCas:'MONOTONIC_SERIAL_AND_PREDECESSOR_DIGEST',rootSqlSignatureVerification:'APPLICATION_AND_NATIVE_WORKER_NOT_SQL',visualState:'BASELINE_BEFORE_ROOT_TESTS'};
}
