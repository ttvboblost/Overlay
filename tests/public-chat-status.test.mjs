import test from "node:test";
import assert from "node:assert/strict";
import vm from "node:vm";
import {readFileSync} from "node:fs";
const server=readFileSync(new URL("../server.js",import.meta.url),"utf8");
const source=server.slice(server.indexOf("const youtubeChatCache="),server.indexOf("const publicChatConfigCache="));
const videoId="abcdefghijk",channelId="UC"+"a".repeat(22);
function fixture({player,chat=true,reply={continuationContents:{liveChatContinuation:{actions:[],continuations:[{timedContinuationData:{continuation:"next"}}]}}}}){
 const requests=[];
 const data={liveChatRenderer:{continuation:"initial"}};
 const html="var ytInitialPlayerResponse = "+JSON.stringify(player)+"; var ytInitialData = "+JSON.stringify(chat?data:{})+'; "INNERTUBE_API_KEY":"fixture","INNERTUBE_CONTEXT":{}';
 const fetch=async(url,opts)=>{requests.push({url,opts});return url.includes("youtubei/")?{ok:true,json:async()=>reply}:{ok:true,url:"https://www.youtube.com/watch?v="+videoId,text:async()=>html};};
 const send=vm.runInNewContext(source+"\nsendYoutubeChat",{fetch,URL,AbortSignal,console:{error(){}}});
 const run=async(target={channelId},cursor="",cursorId="")=>{const res={code:200,status(n){this.code=n;return this;},json(x){this.body=x;return this;}};await send(target,cursor,cursorId,res);return res;};
 return {run,requests};
}
const confirmed={videoDetails:{videoId,channelId,isLive:true},microformat:{playerMicroformatRenderer:{liveBroadcastDetails:{isLiveNow:true}}}};
test("public YouTube channel ID routes to its channel, and prior-live cursor is not reused",async()=>{
 const f=fixture({player:confirmed});const r=await f.run({channelId},"old-token","other_video");
 assert.equal(r.body.status,"live");assert.equal(r.body.videoId,videoId);
 assert.equal(f.requests[0].url,"https://www.youtube.com/channel/"+channelId+"/live");
 assert.equal(JSON.parse(f.requests[1].opts.body).continuation,"initial");
 await f.run({channelId},"current-token",videoId);
 assert.equal(JSON.parse(f.requests.at(-1).opts.body).continuation,"current-token");
});
test("offline is confirmed explicitly; live without chat stays live; unknown/mismatched and replay responses are not mistaken for live",async()=>{
 const off=fixture({player:{videoDetails:{videoId,channelId},microformat:{playerMicroformatRenderer:{liveBroadcastDetails:{isLiveNow:false}}}}});
 assert.equal((await off.run()).body.status,"offline");await off.run();assert.equal(off.requests.length,1);
 const noChat=fixture({player:confirmed,chat:false});const r=await noChat.run();assert.equal(r.body.status,"live");assert.equal(r.body.chatAvailable,false);
 const unknown=fixture({player:{}});assert.equal((await unknown.run()).code,502);
 const wrong=fixture({player:{...confirmed,videoDetails:{...confirmed.videoDetails,channelId:"UC"+"b".repeat(22)}}});assert.equal((await wrong.run()).code,502);
 const invalid=fixture({player:confirmed});assert.equal((await invalid.run({handle:"https://evil.invalid"})).code,400);assert.equal(invalid.requests.length,0);
 const replay=fixture({player:confirmed,reply:{continuationContents:{liveChatContinuation:{actions:[{replayChatItemAction:{actions:[{addChatItemAction:{item:{liveChatTextMessageRenderer:{message:{simpleText:"old"}}}}}]}}],continuations:[]}}}});
 assert.equal((await replay.run()).body.messages.length,0);
});
