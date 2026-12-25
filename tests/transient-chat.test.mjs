import test from "node:test";
import assert from "node:assert/strict";
import transient from "../server/transient-chat.js";
test("temporary chat is account/broadcast scoped, bounded and expires without persistence",()=>{
 let now=0;
 const memory=transient.createTransientChat({now:()=>now,ttl:1000,maxChannels:2,maxMessages:2});
 try{
  const live={id:"a",startedAt:"2026-01-01T01:00:00Z"},next={id:"b",startedAt:"2026-01-01T02:00:00Z"};
  const item=(id,received_at)=>({provider_message_id:id,received_at,content:id});
  memory.append("A","C",live,[item("previous","2026-01-01T00:00:00Z"),item("1","2026-01-01T01:01:00Z"),item("2","2026-01-01T01:02:00Z"),item("3","2026-01-01T01:03:00Z")]);
  assert.deepEqual(memory.read("A","C",live).map(m=>m.content),["2","3"]);
  assert.deepEqual(memory.read("B","C",live),[]);
  memory.remove("A","C","2");assert.deepEqual(memory.read("A","C",live).map(m=>m.content),["3"]);
  assert.deepEqual(memory.read("A","C",next),[]);
  memory.append("A","C",next,[item("4","2026-01-01T02:01:00Z")]);assert.equal(memory.read("A","C",next).length,1);
  assert.deepEqual(memory.read("A","C",null),[]);
  memory.append("A","C",next,[item("5","2026-01-01T02:02:00Z")]);now=1001;memory.sweep();assert.deepEqual(memory.read("A","C",next),[]);
 }finally{memory.close();}
});
