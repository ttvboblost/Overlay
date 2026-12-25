import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import vm from "node:vm";
const source=readFileSync(new URL("../public/studio-mod-center.js",import.meta.url),"utf8");
const section=(from,to)=>source.slice(source.indexOf(from),source.indexOf(to,source.indexOf(from)));
function deck(api){
  const state={deckVisible:true,deckChannels:[{id:"t",platform:"twitch"},{id:"y",platform:"youtube"}]};
  const data=new Map();
  const context={state,api,location:{pathname:"/studio/test"},renderMessages(){},refreshChatLive(){},loadHistory(){},
    localStorage:{getItem:k=>data.get(k),setItem:(k,v)=>data.set(k,v)},
    updatePreview:(_,channels)=>channels.map(c=>c.id).join(",")};
  const methods=vm.runInNewContext(section("function deckKey(","function setLiveStatus")+
    section("function renderDeckPreview()","\n    }")+"\n}"+
    "\n({deckKey,saveDeck,syncDeck,restoreDeck,renderDeckPreview,setLegacyDeckSelection})",context);
  methods.restoreDeck();
  return {...methods,state};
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
test("account save transfers to another device without overwriting independent chat during quick switches",async()=>{
  let remote;
  const a=deck(async (path,options)=>{
    assert.equal(path,"/api/mod-center/deck");
    const value=JSON.parse(options.body);
    assert.equal(value.scope,"account");
    remote={options:value.options,revision:"new"};
    return {saved:true,deck:remote};
  });
  a.state.deckScope="account";
  await a.syncDeck({preview:"y",chat:["t"],emotes:false},a.deckKey());
  const b=deck();
  b.state.deckScope="account";
  b.restoreDeck(remote);
  assert.equal(b.renderDeckPreview(),"y");
  assert.equal(b.state.deckOptions.emotes,false);
  b.saveDeck({...b.state.deckOptions,preview:"t"},b.deckKey());
  b.restoreDeck(remote);
  assert.equal(b.renderDeckPreview(),"t");
  assert.deepEqual([...b.state.deckChannelIds],["t"]);
  b.restoreDeck({...remote,revision:"newer"});
  assert.equal(b.renderDeckPreview(),"y");
});
test("failed save leaves current chat and selection intact",async()=>{
  const a=deck(async()=>{throw new Error("offline");});
  a.state.deckScope="account";
  await assert.rejects(a.syncDeck({preview:"y",chat:[]},a.deckKey()),/offline/);
  assert.equal(a.renderDeckPreview(),"t");
  assert.equal(a.state.deckChannelIds.length,2);
});

test("a draft keeps its original revision even after a workspace reload",async()=>{
  const a=deck(async (_,options)=>{
    assert.equal(JSON.parse(options.body).revision,"before");
    throw Object.assign(new Error("conflict"),{status:409});
  });
  a.state.deckScope="owner";
  a.restoreDeck({options:{preview:"y",chat:["y"]},revision:"before"});
  const initial=a.state.deckRevision;
  a.restoreDeck({options:{preview:"t",chat:["t"]},revision:"after"});
  await assert.rejects(a.syncDeck({preview:"y",chat:[]},a.deckKey(),initial),{status:409});
  assert.equal(a.state.deckRevision,"after");
  assert.equal(a.renderDeckPreview(),"t");
});

test("A hidden Deck keeps the selection without starting a background player",()=>{
  const m=deck();
  m.state.deckVisible=false;
  m.saveDeck({preview:"y",chat:["t"]},m.deckKey());
  assert.equal(m.renderDeckPreview(),undefined);
  m.state.deckVisible=true;
  assert.equal(m.renderDeckPreview(),"y");
});
