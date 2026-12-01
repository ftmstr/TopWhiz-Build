import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {canonicalHash} from '../src/canonical.mjs';
const v=JSON.parse(readFileSync(process.argv[2],'utf8')),p=v.processCrash;
assert.equal(p.scope,'LINUX_SIGKILL_PROCESS_GROUP_DISPOSABLE_LOCAL_D1');assert.equal(p.cases,4);assert.equal(p.lifecycle.length,4);
assert.deepEqual(p.lifecycle.map(x=>x.phase),['vote-before','vote-after','activate-after','advance-after']);
for(const x of p.lifecycle){assert.equal(x.killed.exitSignal,'SIGKILL');assert.equal(x.killed.liveGroupMembers,0);assert.equal(x.killed.portClosed,true);assert.equal(x.httpResponseDelivered,false);assert.equal(x.persistentStoreReopened,true);assert.ok(x.killed.workerdPids.length&&x.restarted.workerdPids.length);assert.notEqual(x.killed.hostPid,x.restarted.hostPid);assert.ok(x.restarted.workerdPids.every(y=>!x.killed.workerdPids.includes(y)));assert.equal(await canonicalHash(x.before),x.beforeHash);assert.equal(await canonicalHash(x.atGate),x.atGateHash);assert.equal(await canonicalHash(x.afterRestart),x.afterRestartHash);assert.equal(x.atGateHash,x.afterRestartHash)}
assert.equal(p.lifecycle[0].beforeHash,p.lifecycle[0].afterRestartHash);assert.equal(p.lifecycle[1].afterRestart.epoch,1);assert.equal(p.lifecycle[2].afterRestart.epoch,1);assert.equal(p.lifecycle[3].afterRestart.serial,2);
assert.equal(v.portsClosed,true);console.log('PASS TUR73 offline lifecycle records 4/4; process events remain CI observations');
