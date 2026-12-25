import test from "node:test";
import assert from "node:assert/strict";
import vm from "node:vm";
import {readFileSync} from "node:fs";
const source=readFileSync(new URL("../supabase/functions/studio-sync-v2/index.ts",import.meta.url),"utf8");
const section=source.slice(source.indexOf('if (action === "list-connections")'),source.indexOf('if (action === "change-platform-connection")'));
test("optional Edge projection is owner-bound, excludes both legacy chat namespaces, and leaves legacy clients compatible",async()=>{
  const rows=[
    {owner_email:"a",kind:"twitch",label:"Twitch"},
    {owner_email:"a",kind:"other",label:"MOD CENTER CHANNEL fixture"},
    {owner_email:"a",kind:"other",label:"MOD CENTER EVENT fixture"},
    {owner_email:"a",kind:"other",label:"MOD CENTER CHAT fixture 001",public_value:"x".repeat(1900)},
    {owner_email:"a",kind:"other",label:"MOD CENTER STAGING CHAT fixture 001",public_value:"y".repeat(1900)},
    {owner_email:"a",kind:"obs",label:"MOD CENTER CHAT custom label"},
    {owner_email:"b",kind:"twitch",label:"Twitch"}
  ];
  async function run(excludeChatHistory){
    let result=rows.slice();const predicates=[];
    const builder={select(){return this;},eq(key,value){assert.equal(key,"owner_email");assert.equal(value,"a");result=result.filter(r=>r[key]===value);return this;},or(expr){
      predicates.push(expr);
      const match=/^kind\.neq\.other,label\.not\.like\.(MOD CENTER (?:STAGING )?CHAT )\*$/.exec(expr);
      assert.ok(match,"fixed allowlisted expression");
      result=result.filter(r=>r.kind!=="other"||!r.label.startsWith(match[1]));return this;
    },order(){return Promise.resolve({data:result,error:null});}};
    const input={action:"list-connections",body:{excludeChatHistory},db:{from(name){assert.equal(name,"studio_connections");return builder;}},sessionEmail:"a",json:data=>data};
    const response=await vm.runInNewContext("(async()=>{"+section+"})()",input);
    return {rows:response.connections,predicates};
  }
  const old=await run(undefined),filtered=await run(true);
  assert.equal(old.rows.length,6);assert.equal(filtered.rows.length,4);
  assert.equal(filtered.predicates.length,2);
  assert.equal((await run("true")).rows.length,6);
  assert.ok(filtered.rows.every(row=>row.owner_email==="a"));
  assert.ok(filtered.rows.some(row=>row.kind==="obs"));
  assert.ok(JSON.stringify(filtered.rows).length<JSON.stringify(old.rows).length/5);
});
