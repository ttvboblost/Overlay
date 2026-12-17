import test from "node:test";
import assert from "node:assert/strict";
import vm from "node:vm";
import {readFileSync} from "node:fs";
const read=file=>readFileSync(new URL("../"+file,import.meta.url),"utf8");
const client=read("public/studio-mod-center.js"),server=read("server.js");
const between=(s,from,to)=>s.slice(s.indexOf(from),s.indexOf(to,s.indexOf(from)));
const {parseTwitch,twitchPieces,nativeTwitchMessage}=vm.runInNewContext(
  between(client,"function parseTwitch(","function flushTwitchQueue(")+
  between(client,"function twitchPieces(","function drawChatText(")+
  between(server,"function nativeTwitchMessage(","app.post(")+
  "({parseTwitch,twitchPieces,nativeTwitchMessage})",{});
test("IRC to stored message preserves repeated emotes and Unicode",()=>{
 const raw="@id=abc;tmi-sent-ts=12345;emotes=25:2-6,8-12;user-id=23 :viewer!a@b PRIVMSG #test :🎧 Kappa Kappa";
 const parsed=parseTwitch(raw),message=nativeTwitchMessage(parsed,{platform:"twitch"});
 const parts=twitchPieces(message.content,message.emotes);
 assert.equal(parts.filter(p=>p.id==="25").length,2);
 assert.equal(parts.map(p=>p.name||p).join(""),message.content);
 assert.equal(message.author_platform_id,"23");
});
test("malformed tags cannot provide image paths or discard chat text",()=>{
 for(const tag of ["../a:0-3","https://example.test:0-4","1:50-51","1:5-2","a".repeat(513)]){
  assert.equal(twitchPieces("Kappa",tag)[0],"Kappa");
 }
 assert.equal(nativeTwitchMessage({id:"1",emotes:"25:0-4"},{platform:"youtube"}).emotes,undefined);
});
test("delayed open and ping from a replaced Twitch socket cannot send",()=>{
 class Socket {
  static OPEN=1;
  readyState=1;
  sent=[];
  send(line){this.sent.push(line);}
 }
 const state={};
 const connect=vm.runInNewContext(between(client,"function connectTwitch(","async function pollYouTube(")+"\nconnectTwitch",
  {state,WebSocket:Socket,setChatStatus(){},setInterval(){},flushTwitchQueue(){}});
 connect([{login:"test"}]);
 const stale=state.socket;
 stale.readyState=2;
 stale.onopen();
 stale.onmessage({data:"PING :test"});
 assert.deepEqual(stale.sent,[]);
 connect([{login:"test"}]);
 stale.readyState=1;
 stale.onopen();
 assert.deepEqual(stale.sent,[]);
 state.socket.onopen();
 state.socket.onmessage({data:"PING :test"});
 assert.equal(state.socket.sent.at(-1),"PONG :test");
});
