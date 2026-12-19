import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import vm from "node:vm";
const source=readFileSync(new URL("../public/studio-app.js",import.meta.url),"utf8");
const config=source.slice(source.indexOf("function stingerConfig()"),source.indexOf("function applySharedSettings()"));
for(const [value,expected] of [["5",5000],["2.7",2700],["11.7",11700],["",4200]]){
 test("Stinger total duration "+expected,()=>{
  const cfg=vm.runInNewContext(config+";stingerConfig()",{state:{settings:{stinger:{holdMs:2500}}},document:{getElementById:id=>id==="stingerHold"?{value}:null},stingerImageUrl:"",stingerAudioUrl:""});
  assert.equal(cfg.duration,expected);
  assert.equal(cfg.holdMs,expected-1700);
  assert.equal(cfg.cut,50);
 });
}
test("server schedules the requested cut",async()=>{
 const server=readFileSync(new URL("../server.js",import.meta.url),"utf8");
 const part=server.slice(server.indexOf("const cutMs=Math.round(total"),server.indexOf("await savePersistentState(key,nextState,ws.sessionToken);",server.indexOf("const cutMs=Math.round(total")));
 for(const cut of [10,50,90]){
  let wait;
  await vm.runInNewContext("(async()=>{"+part+"})()",{performance,total:5000,transition:{config:{cut}},setTimeout:(cb,ms)=>{wait=ms;cb()}});
  assert.equal(wait,50*cut);
 }
});
