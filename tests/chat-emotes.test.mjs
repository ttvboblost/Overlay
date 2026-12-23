import test from "node:test";
import assert from "node:assert/strict";
import vm from "node:vm";
import {readFileSync} from "node:fs";
const code=readFileSync(new URL("../public/studio-mod-center.js",import.meta.url),"utf8");
class FakeImage{
  constructor(){this.handlers={};this.style={};}
  addEventListener(type,callback){this.handlers[type]=callback;}
  replaceWith(node){this.replacement=node;}
  fire(type){this.handlers[type]?.();}
}
const document={createElement(tag){assert.equal(tag,"img");return new FakeImage();},createTextNode(text){return {textContent:text};}};
let now=1_000_000;
const {kickPieces,drawChatText,reconcileChatList}=vm.runInNewContext(
  code.slice(code.indexOf("function twitchPieces("),code.indexOf("function renderMessages("))+
  ";({kickPieces,drawChatText,reconcileChatList})",{document,Date:{now:()=>now}});
function element(){return {children:[],append(item){this.children.push(item);},appendChild(item){this.children.push(item);},textContent:""};}
test("Kick webhook tokens render as fixed CDN images alongside Unicode and repeated emotes",()=>{
  const text="🎮 [emote:4147914:duckPls] [emote:4147914:duckPls]!";
  assert.equal(kickPieces(text).filter(p=>p.id==="4147914").length,2);
  const root=element();drawChatText(root,{platform:"kick",content:text},true);
  const images=root.children.filter(x=>x instanceof FakeImage);
  assert.equal(images.length,2);
  assert(images.every(img=>img.src==="https://files.kick.com/emotes/4147914/fullsize"));
  assert.equal(images[0].alt,"duckPls");
  images[0].fire("error");assert.equal(images[0].replacement.textContent,"duckPls");
  assert.equal(root.children[0],"🎮 ");
});
test("malformed Kick tokens cannot supply a URL or replace arbitrary text",()=>{
  const text="[emote:https://example.test:bad] [emote:../abc:bad]";
  const root=element();drawChatText(root,{platform:"kick",content:text},true);
  assert.deepEqual(root.children,[text]);
});
test("Twitch uses animated format first, then static and text fallback",()=>{
  const root=element();
  drawChatText(root,{platform:"twitch",content:"Kappa",emotes:"25:0-4"},true);
  const image=root.children[0];
  assert.equal(image.src,"https://static-cdn.jtvnw.net/emoticons/v2/25/animated/dark/1.0");
  image.fire("error");assert.equal(image.src,"https://static-cdn.jtvnw.net/emoticons/v2/25/static/dark/1.0");
  image.fire("error");assert.equal(image.replacement.textContent,"Kappa");
});
test("Cached static loads do not postpone retrying animated Twitch emotes",()=>{
  const make=()=>{const root=element();drawChatText(root,{platform:"twitch",content:"Dance",emotes:"emotesv2_test:0-4"},true);return root.children[0];};
  const start=now;
  const first=make();assert.match(first.src,/\/animated\//);
  first.fire("error");assert.match(first.src,/\/static\//);first.fire("load");
  now=start+4*60_000;
  const cached=make();assert.match(cached.src,/\/static\//);cached.fire("load");
  now=start+6*60_000;
  const retried=make();assert.match(retried.src,/\/animated\//);
});
test("Unicode YouTube emojis and disabled image preference remain unchanged",()=>{
  for(const message of [{platform:"youtube",content:"🎮 ❤️"},{platform:"kick",content:"[emote:1:Test]"}]){
    const root=element();drawChatText(root,message,message.platform==="youtube");
    assert.equal(message.platform==="youtube"?root.children[0]:root.textContent,message.content);
  }
});
test("Appending chat keeps existing animated DOM nodes mounted and removes stale items",()=>{
  const old={},next={},stale={},list={children:[old,stale],insertBefore(node,before){
    const existing=this.children.indexOf(node);if(existing>=0)this.children.splice(existing,1);
    const index=before?this.children.indexOf(before):this.children.length;this.children.splice(index,0,node);
    moved.push(node);
  }},moved=[];
  stale.remove=()=>list.children.splice(list.children.indexOf(stale),1);
  old.remove=()=>{throw Error("unchanged message detached");};
  reconcileChatList(list,[old,next]);assert.deepEqual(list.children,[old,next]);assert.deepEqual(moved,[next]);
});
