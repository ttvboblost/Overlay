import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
const source=readFileSync(new URL('../server.js',import.meta.url),'utf8');
function setup(){
 let calls=0, fail=false;
 const row={id:'row',kind:'twitch',public_value:'channel',secret_ciphertext:'stored'};
 let stored={access_token:'old',refresh_token:'refresh',expires_at:0};
 const context=vm.createContext({allStudioConnections:async u=>u.allowed===false?[]:[row],decryptConnectionSecret:()=>JSON.stringify(stored),performNativePlatformRefresh:async()=>{calls++;await Promise.resolve();if(fail)throw Error('offline');stored={access_token:'new',refresh_token:'rotated',expires_at:Date.now()+3600000};return stored;}});
 const start=source.indexOf('const nativeRefreshInFlight=new Map();'),end=source.indexOf('async function performNativePlatformRefresh',start);
 assert.ok(start>=0&&end>start);
 vm.runInContext(source.slice(start,end),context);
 const run=(sid,tokens={access_token:'old'},allowed=true)=>context.refreshNativePlatformToken({sid,sub:'owner',email:'owner@example.test',allowed},'twitch',row,'channel',tokens);
 return {run,calls:()=>calls,fail:v=>{fail=v},switchAccount:()=>{row.public_value='other'}};
}
test('concurrent authorized sessions share a single refresh',async()=>{const s=setup();const [a,b]=await Promise.all([s.run('a'),s.run('b')]);assert.equal(s.calls(),1);assert.equal(a.refresh_token,'rotated');assert.equal(b.access_token,'new');});
test('stale caller reuses persisted rotated token',async()=>{const s=setup();await s.run('a');assert.equal((await s.run('b')).access_token,'new');assert.equal(s.calls(),1);});
test('unauthorized session cannot join refresh',async()=>{const s=setup();await assert.rejects(s.run('bad',{},false),/indisponível/);assert.equal(s.calls(),0);});
test('failed refresh releases lock for retry',async()=>{const s=setup();s.fail(true);await assert.rejects(s.run('a'),/offline/);s.fail(false);assert.equal((await s.run('a')).access_token,'new');assert.equal(s.calls(),2);});

test('stale account cannot refresh after account switch',async()=>{const s=setup();s.switchAccount();await assert.rejects(s.run('a'),/indisponível/);assert.equal(s.calls(),0);});
