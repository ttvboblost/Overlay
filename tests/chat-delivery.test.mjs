import test from "node:test";
import assert from "node:assert/strict";
import vm from "node:vm";
import {readFileSync} from "node:fs";
const server=readFileSync(new URL("../server.js",import.meta.url),"utf8");
const client=readFileSync(new URL("../public/studio-mod-center.js",import.meta.url),"utf8");
const id="00000000-0000-0000-0000-000000000001";
function fixture(platform,reply){
  const routes={},events=[],calls=[];
  const register=(path,handler)=>routes[path.split("/").pop()]=handler;
  const start=server.indexOf('app.get("/api/mod-center/chat/poll"');
  vm.runInNewContext(server.slice(start,server.indexOf('app.post("/api/mod-center/chat/delete"',start)),{
    URLSearchParams,app:{get:register,post:register},readStudioSession:req=>req.user,
    nativeChannelContext:async(user,key)=>{
      if(key!==id||user.email!=="owner")throw Error("Canal indisponível");
      return {channel:{platform,id,provider_id:"own"},account:{accountId:"sender",tokens:{}}};
    },
    nativeFetch:async(provider,tokens,path,options)=>{calls.push({path,options});return reply;},
    findNativeYouTubeLive:async()=>({liveChatId:"livechat",videoId:"new"}),
    recordNativeEvent:async(...args)=>events.push(args),youtubeChatIdentity:active=>({id:active.videoId+":"+active.liveChatId,startedAt:""}),nativeChatHistory:{read(){},append(){}},nativeYouTubeSearchCache:new Map()
  });
  async function run(route,extra={},user={email:"owner"}){
    const res={code:200,set(){return this;},status(code){this.code=code;return this;},json(data){this.data=data;return this;}};
    await routes[route]({body:{channelId:id,message:" olá ",...extra},query:{channelId:id,...extra},user},res);
    return res;
  }
  return {run,events,calls};
}
test("Twitch dropped and unconfirmed messages never produce a delivery event",async()=>{
  for(const reply of [{data:[{is_sent:false,drop_reason:{message:"private"}}]},{data:[]},{}]){
    const f=fixture("twitch",reply);
    const r=await f.run("send");
    assert.ok(r.code>=400);
    assert.doesNotMatch(JSON.stringify(r.data),/private/);
    assert.equal(f.events.length,0);
    assert.equal(f.calls.length,1);
  }
});
test("Both providers confirm sends with account-bound targets and no cross-account fallback",async()=>{
  for(const platform of ["twitch","youtube"]){
    const f=fixture(platform,platform==="twitch"?{data:[{is_sent:true}]}:{id:"message"});
    assert.equal((await f.run("send",{},null)).code,401);
    assert.equal((await f.run("send",{},{email:"neighbor"})).code>=400,true);
    assert.equal(f.calls.length,0);
    assert.equal((await f.run("send")).data.sent,true);
    assert.equal(f.events.length,1);
    const body=JSON.parse(f.calls[0].options.body);
    if(platform==="twitch")assert.deepEqual(body,{broadcaster_id:"own",sender_id:"sender",message:"olá"});
    else assert.equal(body.snippet.liveChatId,"livechat");
  }
  assert.ok((await fixture("youtube",{}).run("send")).code>=400);
});
test("YouTube pagination stays with its original live broadcast",async()=>{
  const f=fixture("youtube",{items:[],nextPageToken:"next"});
  for(const videoId of ["old","new"]){
    const r=await f.run("poll",{videoId,pageToken:"cursor"});
    assert.equal(r.data.videoId,"new");
    assert.equal(f.calls.at(-1).path.includes("pageToken=cursor"),videoId==="new");
  }
});
test("Sending twice while pending preserves the next draft and reports partial delivery",async()=>{
  const input={value:"mensagem"},button={},statuses=[];
  const mount={querySelector:key=>key.includes("input")?input:button};
  const ev={preventDefault(){},currentTarget:{closest:()=>mount}};
  let calls=0;
  const send=vm.runInNewContext("("+client.slice(client.indexOf("async function sendMessage("),client.indexOf("async function selectPreviewChannel("))+")",{
    channelsForSend:()=>[{platform:"youtube",id:"a"},{platform:"twitch",id:"b"}],
    api:async()=>{if(++calls===2)throw Error("rejected");},setChatStatus:s=>statuses.push(s)
  });
  const a=send(ev),b=send(ev);
  input.value="próxima";
  await Promise.all([a,b]);
  assert.equal(calls,2);
  assert.equal(input.value,"próxima");
  assert.equal(button.disabled,false);
  assert.match(statuses[0],/1 falharam|1 falhou/);
});
