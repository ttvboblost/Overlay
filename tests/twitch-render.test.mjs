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
