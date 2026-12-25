import test from "node:test";
import assert from "node:assert/strict";
import vm from "node:vm";
import {readFileSync} from "node:fs";
const code=readFileSync(new URL("../public/studio-mod-center.js",import.meta.url),"utf8");
function fixture(){
 const sockets=[],intervals=new Set(),timeouts=new Set(),pending=[],messages=[];
 class Socket{
  static OPEN=1;
  readyState=1;sent=[];
  constructor(){sockets.push(this);}
  send(m){this.sent.push(m);}
  close(){this.readyState=3;this.onclose?.();}
 }
 const channels=[{id:"tw",login:"studio",platform:"twitch"},{id:"yt",platform:"youtube"}];
 const state={channels,queue:[],messages:[],chatLives:new Map(),chatChecks:new Map(),mounts:[],kickStreams:new Map(),kickHealth:new Map(),pollTimers:new Map(),pageTokens:new Map(),paused:false,stopped:false};
 const env={state,WebSocket:Socket,URLSearchParams,channelRevision:0,previews:new Map(),pendingLive:new Map(),
  setChatStatus(){},chatChannels:()=>channels,refreshChatLive(){},renderMessages(){},applyChatSession:(_,data)=>data.live?{id:data.streamId}:null,messageInLive:()=>true,flushTwitchQueue(){},parseTwitch:()=>null,addMessages:rows=>messages.push(...rows),
  api:()=>new Promise(resolve=>pending.push(resolve)),
  setInterval(fn){intervals.add(fn);return fn;},clearInterval(fn){intervals.delete(fn);},
  setTimeout(fn,ms){const timer={fn,ms};timeouts.add(timer);return timer;},clearTimeout(t){timeouts.delete(t);}};
 const api=vm.runInNewContext(code.slice(code.indexOf("function connectTwitch("),code.indexOf("async function removeMessage("))+
 ';({connectTwitch,pollYouTube,stopRealtime,setPaused})',env);
 return {...api,state,sockets,pending,messages,intervals,timeouts,start:()=>api.connectTwitch([channels[0]])};
}
test("Unexpected Twitch disconnect retries once and stops retrying on pause",()=>{
 const s=fixture();s.start();s.sockets[0].close();
 assert.equal(s.timeouts.size,1);
 const [retry]=s.timeouts;s.timeouts.delete(retry);retry.fn();
 assert.equal(s.sockets.length,2);assert.equal(s.intervals.size,1);
 s.sockets[1].onopen();assert.ok(s.sockets[1].sent.includes("JOIN #studio"));
 s.sockets[1].close();const [later]=s.timeouts;
 s.setPaused(true);assert.equal(s.timeouts.size,0);later.fn();assert.equal(s.sockets.length,2);
});
test("IRC reconnect request retires the old socket and logout cancels retries",()=>{
 const s=fixture();s.start();
 s.sockets[0].onmessage({data:":tmi.twitch.tv RECONNECT\r\n"});
 assert.equal(s.sockets[0].readyState,3);assert.equal(s.timeouts.size,1);
 const [later]=s.timeouts;s.stopRealtime();later.fn();assert.equal(s.sockets.length,1);
});
test("A delayed YouTube response after pause cannot replace the new cursor or start another timer",async()=>{
 const s=fixture(),channel=s.state.channels[1];
 const first=s.pollYouTube(channel);s.setPaused(true);s.setPaused(false);
 const result=id=>({live:true,streamId:"v:chat",nextPageToken:id,videoId:"v",messages:[{id,content:id}]});
 s.pending[1](result("fresh"));await new Promise(r=>setImmediate(r));
 s.pending[0](result("stale"));await first;
 assert.equal(s.state.pageTokens.get("yt").token,"fresh");
 assert.equal(s.messages.length,1);assert.equal(s.timeouts.size,1);
 s.setPaused(false);assert.equal(s.pending.length,2);
});
test("Repeated Twitch failures use capped delays without duplicating persistence timers",()=>{
 const s=fixture();s.start();
 for(const ms of [1000,2000,4000,8000,16000,30000,30000]){
   s.sockets.at(-1).close();
   const [timer]=s.timeouts;
   assert.equal(timer.ms,ms);s.timeouts.delete(timer);timer.fn();
   assert.equal(s.intervals.size,1);
 }
 s.stopRealtime();assert.equal(s.intervals.size,0);
});
