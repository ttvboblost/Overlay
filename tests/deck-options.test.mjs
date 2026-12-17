import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import vm from "node:vm";
const source=readFileSync(new URL("../public/studio-mod-center.js",import.meta.url),"utf8");
const section=(from,to)=>source.slice(source.indexOf(from),source.indexOf(to,source.indexOf(from)));
function deck(){
  const state={deckChannels:[{id:"t",platform:"twitch"},{id:"y",platform:"youtube"}]};
  const data=new Map();
  const context={state,location:{pathname:"/studio/test"},renderMessages(){},
    localStorage:{getItem:k=>data.get(k),setItem:(k,v)=>data.set(k,v)},
    updatePreview:(_,channels)=>channels.map(c=>c.id).join(",")};
  const api=vm.runInNewContext(section("function deckKey()","function setLiveStatus")+
    section("function renderDeckPreview()","\n    }")+"\n}"+
    "\n({deckKey,saveDeck,restoreDeck,renderDeckPreview,setLegacyDeckSelection})",context);
  api.restoreDeck();
  return {...api,state};
}
test("Deck filters unowned channels and restores independent preview and chat",()=>{
  const m=deck();
  m.saveDeck({preview:"y",chat:["t","unknown"],time:true,badges:false,scroll:false},m.deckKey());
  m.state.deckChannels.reverse();
  m.restoreDeck();
  assert.equal(m.renderDeckPreview(),"y");
  assert.deepEqual([...m.state.deckChannelIds],["t"]);
  assert.equal(m.state.deckOptions.badges,false);
  assert.equal(m.state.deckOptions.time,true);
  assert.equal(m.state.deckOptions.scroll,false);
});
test("Deck keeps empty chat, rejects stale settings and never renders an unowned preview",()=>{
  const m=deck(),scope=m.deckKey();
  m.saveDeck({preview:"unknown",chat:[]},scope);
  m.restoreDeck();
  assert.equal(m.renderDeckPreview(),"t");
  assert.equal(m.state.deckChannelIds.length,0);
  m.state.deckChannels=[{id:"other",platform:"youtube"}];
  assert.throws(()=>m.saveDeck({preview:"y"},scope),/mudaram/);
  m.restoreDeck();
  assert.equal(m.renderDeckPreview(),"other");
  assert.deepEqual([...m.state.deckChannelIds],["other"]);
});

test("existing saved selections stay limited to owned channels and new preferences take priority",()=>{
  const m=deck();
  m.setLegacyDeckSelection('["y","foreign"]');
  m.restoreDeck();
  assert.deepEqual([...m.state.deckChannelIds],["y"]);
  m.saveDeck({chat:["t"]},m.deckKey());
  m.restoreDeck();
  assert.deepEqual([...m.state.deckChannelIds],["t"]);
});
