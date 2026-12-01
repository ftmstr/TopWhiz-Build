/** CI only. Real PostgreSQL16 row-locked admission and local drain ledger. */
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {randomBytes,createPublicKey,verify,createHash} from 'node:crypto';
import {canonicalBytes} from '../src/canonical.mjs';
import {join} from 'node:path';
export async function openBarrier(root,receiverPublicPin){
 assert.match(receiverPublicPin,/^[A-Za-z0-9_-]{43}$/);
 const receiverRaw=Buffer.from(receiverPublicPin,'base64url');assert.equal(receiverRaw.length,32);
 const receiverKey=createPublicKey({key:Buffer.concat([Buffer.from('302a300506032b6570032100','hex'),receiverRaw]),format:'der',type:'spki'});
 const raw=process.env.TUR65_DATABASE_URL,u=new URL(raw);assert.equal(process.env.CI,'true');assert.equal(process.env.TUR65_DISPOSABLE_PG16,'1');assert.equal(u.hostname,'127.0.0.1');assert.equal(u.port,'5432');assert.equal(u.pathname,'/topwhiz_test');assert.equal(u.username,'topwhiz_test');
 const {Client}=createRequire(join(root,'services/prices-worker/package.json'))('pg');
 const suffix=randomBytes(5).toString('hex'),s='tw79_'+suffix,roles=['owner','writer','writer2','rights','reader','receiver'].map(x=>'tw79_'+x+'_'+suffix),clients=[],created=[];
 const rootDb=new Client({connectionString:raw,statement_timeout:5000,connectionTimeoutMillis:5000});let schema=false;
 const close=async()=>{try{for(const c of clients)await c.end();if(schema)await rootDb.query('DROP SCHEMA '+s+' CASCADE');for(const n of created.reverse())await rootDb.query('DROP ROLE '+n)}finally{await rootDb.end()}};
 try{
 await rootDb.connect();const version=Number((await rootDb.query("SELECT current_setting('server_version_num') n")).rows[0].n);assert.ok(version>=160000&&version<170000);
 const identities=[];
 for(let i=0;i<roles.length;i++){const pw=randomBytes(24).toString('hex');await rootDb.query("CREATE ROLE "+roles[i]+" LOGIN PASSWORD '"+pw+"' NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOINHERIT");created.push(roles[i]);const url=new URL(raw);url.username=roles[i];url.password=pw;const c=new Client({connectionString:url.href,statement_timeout:5000,connectionTimeoutMillis:5000});await c.connect();clients.push(c);const q=(await c.query("SELECT session_user AS login,pg_backend_pid() AS pid,rolsuper,rolcreaterole,rolcreatedb,rolreplication FROM pg_roles WHERE rolname=session_user")).rows[0];assert.equal(q.login,roles[i]);for(const k of ['rolsuper','rolcreaterole','rolcreatedb','rolreplication'])assert.equal(q[k],false);identities.push({role:['owner','writer','writer2','rights','reader','receiver'][i],pid:q.pid})}
 assert.equal(new Set(identities.map(x=>x.pid)).size,6);
 const [owner,w,w2,rights,reader,receiver]=clients,A=s+'.assets',L=s+'.leases',F=s+'.step',ACK=s+'.receiver_acks',ACKF=s+'.receiver_ack';await rootDb.query('CREATE SCHEMA '+s+' AUTHORIZATION '+roles[0]);schema=true;
 await owner.query('REVOKE ALL ON SCHEMA '+s+' FROM PUBLIC');
 await owner.query('CREATE TABLE '+A+"(id text PRIMARY KEY,generation integer NOT NULL CHECK(generation>0),phase text NOT NULL CHECK(phase IN ('open','requested','draining','effective_local','quarantined')))");
 await owner.query('CREATE TABLE '+L+"(asset text REFERENCES "+A+"(id),token text NOT NULL,generation integer NOT NULL,holder text NOT NULL,expires timestamptz NOT NULL,state text NOT NULL CHECK(state IN ('active','local_terminal','uncertain')),PRIMARY KEY(asset,token))");
 await owner.query('CREATE TABLE '+ACK+'(asset text NOT NULL,token text NOT NULL,generation integer NOT NULL,nonce text NOT NULL UNIQUE,sha256 text NOT NULL,byte_count integer NOT NULL,accepted_at timestamptz NOT NULL DEFAULT clock_timestamp(),PRIMARY KEY(asset,token),FOREIGN KEY(asset,token) REFERENCES '+L+'(asset,token))');
 const sql='CREATE FUNCTION '+F+'(op text,aid text,tok text,g integer,ttl integer) RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $f$ DECLARE a '+A+'%ROWTYPE; l '+L+'%ROWTYPE; BEGIN '
 +"IF (op IN ('admit','renew','check','terminal') AND session_user NOT IN ('"+roles[1]+"','"+roles[2]+"')) OR (op IN ('request','drain','expire','timeout','complete') AND session_user <> '"+roles[3]+"') THEN RAISE EXCEPTION 'role denied' USING ERRCODE='42501'; END IF; "
 +'SELECT * INTO a FROM '+A+' WHERE id=aid FOR UPDATE; IF NOT FOUND THEN RETURN false; END IF; '
 +"IF op='admit' THEN IF a.phase<>'open' OR a.generation<>g OR ttl<1 OR ttl>60000 THEN RETURN false; END IF; INSERT INTO "+L+" VALUES(aid,tok,g,session_user,clock_timestamp()+ttl*interval '1 millisecond','active') ON CONFLICT DO NOTHING; RETURN FOUND; "
 +"ELSIF op='request' THEN UPDATE "+A+" SET phase='requested',generation=generation+1 WHERE id=aid AND phase='open' AND generation=g; RETURN FOUND; "
 +"ELSIF op='drain' THEN UPDATE "+A+" SET phase='draining' WHERE id=aid AND phase='requested' AND generation=g; RETURN FOUND; "
 +"ELSIF op='expire' THEN IF a.generation<>g THEN RETURN false; END IF; UPDATE "+L+" SET state='uncertain' WHERE asset=aid AND state='active' AND expires<=clock_timestamp(); RETURN FOUND; "
 +"ELSIF op='timeout' THEN UPDATE "+A+" SET phase='quarantined' WHERE id=aid AND phase='draining' AND generation=g AND EXISTS(SELECT 1 FROM "+L+" WHERE asset=aid AND state IN ('active','uncertain')); RETURN FOUND; "
 +"ELSIF op='complete' THEN UPDATE "+A+" SET phase='effective_local' WHERE id=aid AND phase='draining' AND generation=g AND NOT EXISTS(SELECT 1 FROM "+L+" WHERE asset=aid AND state IN ('active','uncertain')); RETURN FOUND; END IF; "
 +'SELECT * INTO l FROM '+L+" WHERE asset=aid AND token=tok; IF NOT FOUND OR l.generation<>g OR l.holder<>session_user OR l.state<>'active' OR l.expires<=clock_timestamp() THEN RETURN false; END IF; "
 +"IF op='check' THEN RETURN a.phase='open' AND a.generation=g; ELSIF op='renew' THEN IF a.phase<>'open' OR a.generation<>g OR ttl<1 OR ttl>60000 THEN RETURN false; END IF; UPDATE "+L+" SET expires=GREATEST(expires,clock_timestamp()+ttl*interval '1 millisecond') WHERE asset=aid AND token=tok; RETURN FOUND; "
 +"ELSIF op='terminal' THEN IF a.phase NOT IN ('open','requested','draining') THEN RETURN false; END IF; UPDATE "+L+" SET state='local_terminal' WHERE asset=aid AND token=tok; RETURN FOUND; END IF; RETURN false; END; $f$";
 await owner.query(sql);
 const ackSql='CREATE FUNCTION '+ACKF+'(aid text,tok text,g integer,n text,d text,nbytes integer) RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $f$ DECLARE a '+A+'%ROWTYPE; l '+L+'%ROWTYPE; BEGIN '
  +"IF session_user <> '"+roles[5]+"' THEN RAISE EXCEPTION 'receiver ack role denied' USING ERRCODE='42501'; END IF; "
  +'SELECT * INTO a FROM '+A+' WHERE id=aid FOR UPDATE; IF NOT FOUND OR a.phase<>'+"'effective_local'"+' THEN RETURN false; END IF; '
  +'SELECT * INTO l FROM '+L+" WHERE asset=aid AND token=tok; IF NOT FOUND OR l.state<>'local_terminal' OR l.generation<>g OR nbytes<>8192 OR length(n)<>43 OR d!~'^[0-9a-f]{64}$' THEN RETURN false; END IF; "
  +'INSERT INTO '+ACK+'(asset,token,generation,nonce,sha256,byte_count) VALUES(aid,tok,g,n,d,nbytes) ON CONFLICT DO NOTHING; RETURN FOUND; END; $f$';
 await owner.query(ackSql);
 const signature=F+'(text,text,text,integer,integer)',ackSignature=ACKF+'(text,text,integer,text,text,integer)';
 await owner.query('REVOKE ALL ON FUNCTION '+signature+' FROM PUBLIC');
 await owner.query('REVOKE ALL ON FUNCTION '+ackSignature+' FROM PUBLIC');
 await owner.query('GRANT USAGE ON SCHEMA '+s+' TO '+roles.slice(1).join(','));
 await owner.query('GRANT EXECUTE ON FUNCTION '+signature+' TO '+roles.slice(1,4).join(','));
 await owner.query('GRANT EXECUTE ON FUNCTION '+ackSignature+' TO '+roles[5]);
 await owner.query('GRANT SELECT ON '+A+','+L+','+ACK+' TO '+roles[4]);
 const call=async(c,op,id,tok='',g=1,ttl=30000)=>(await c.query('SELECT '+F+'($1,$2,$3,$4,$5) ok',[op,id,tok,g,ttl])).rows[0].ok;
 const acl=[];const deny=async(name,p)=>{await assert.rejects(p,e=>e.code==='42501');acl.push({name,sqlstate:'42501'})};
 await deny('writer-direct-update',w.query("UPDATE "+A+" SET phase='open'"));
 await deny('writer-direct-lease-delete',w.query('DELETE FROM '+L));
 await deny('rights-direct-update',rights.query("UPDATE "+A+" SET phase='open'"));
 await deny('reader-mutation',call(reader,'request','none'));
 await deny('writer-rights-op',call(w,'request','none'));
 await deny('rights-admission',call(rights,'admit','none'));
 await deny('writer-create',w.query('CREATE TABLE '+s+'.bad(x int)'));
 await deny('receiver-direct-delete',receiver.query('DELETE FROM '+ACK));
 await deny('writer-ack-function',w.query('SELECT '+ACKF+"($1,$2,$3,$4,$5,$6)",['none','none',1,'x','0'.repeat(64),8192]));
 await deny('reader-ack-function',reader.query('SELECT '+ACKF+"($1,$2,$3,$4,$5,$6)",['none','none',1,'x','0'.repeat(64),8192]));
 const state=async id=>({asset:(await reader.query('SELECT * FROM '+A+' WHERE id=$1',[id])).rows[0],leases:(await reader.query('SELECT token,generation,state,extract(epoch from expires)::text AS expires FROM '+L+' WHERE asset=$1 ORDER BY token',[id])).rows,acks:(await reader.query('SELECT token,generation,nonce,sha256,byte_count FROM '+ACK+' WHERE asset=$1 ORDER BY token',[id])).rows});
 const receiverAck=async(message,signature)=>{
  if(!Array.isArray(message)||message.length!==7||message[0]!=='TPW_CI_RECEIVER_APP_ACK_V1')return false;
  const [,asset,token,generation,nonce,digest,bytes]=message;
  // CI-only known synthetic payload; not a production proof of actual receipt.
  if(typeof asset!=='string'||asset.length>128||typeof token!=='string'||!/^[a-f0-9]{32}$/.test(token)||!Number.isSafeInteger(generation)||generation<1||typeof nonce!=='string'||!/^[A-Za-z0-9_-]{43}$/.test(nonce)||Buffer.from(nonce,'base64url').toString('base64url')!==nonce||bytes!==8192||digest!==createHash('sha256').update(Buffer.alloc(8192,0x54)).digest('hex'))return false;
  let proof;try{proof=Buffer.from(signature,'base64url')}catch{return false}if(proof.length!==64||!verify(null,canonicalBytes(message),receiverKey,proof))return false;
  return (await receiver.query('SELECT '+ACKF+'($1,$2,$3,$4,$5,$6) ok',message.slice(1))).rows[0].ok;
 };
 return {version,identities,acl,close,state,receiverAck,init:async id=>owner.query('INSERT INTO '+A+" VALUES($1,1,'open')",[id]),writer:(...args)=>call(w,...args),writer2:(...args)=>call(w2,...args),rights:(...args)=>call(rights,...args)};
 }catch(e){await close();throw e}
}
