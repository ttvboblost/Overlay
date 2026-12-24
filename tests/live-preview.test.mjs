import test from "node:test";
import assert from "node:assert/strict";
import {readFile} from "node:fs/promises";
import vm from "node:vm";

const read = path => readFile(new URL(path, import.meta.url), "utf8");
const server = await read("../server.js");
const ui = await read("../public/studio-mod-center.js");
function lookup(nativeFetch) {
  const code = server.slice(server.indexOf("const nativeYouTubeSearchCache"),server.indexOf("async function saveOtherConnection"));
  return vm.runInNewContext(code+"\nfindNativeYouTubeLive", {nativeFetch, URLSearchParams});
}
test("YouTube uses a single status filter, isolates accounts and rejects invalid results", async () => {
  let calls = 0;
  const find = lookup(async (_,tokens,path) => {
    calls++;
    if (path.startsWith("search?")) return {items:[]};
    const params = new URLSearchParams(path.split("?")[1]);
    assert.equal(params.get("broadcastStatus"),"active");
    assert.equal(params.has("mine"),false);
    return calls === 1 ? {} : {items:[{id:"live",snippet:{channelId:"a"}}]};
  });
  const channel = {provider_id:"a"};
  await assert.rejects(find({accountId:"a"},channel),/inválida/);
  assert.equal((await find({accountId:"a"},channel)).videoId,"live");
  assert.equal(await find({accountId:"b"},channel),null);
  assert.equal(calls,3);
});
test("YouTube excludes finished streams even if search still returns them",async () => {
  const find = lookup(async (_,tokens,path) => path.startsWith("search?")
    ? {items:[{id:{videoId:"old"}}]}
    : {items:[{id:"old",liveStreamingDetails:{actualStartTime:"start",actualEndTime:"end"}}]});
  assert.equal(await find({accountId:"a"},{provider_id:"b"}),null);
});

class Element {
  constructor(tag) { this.tag=tag; this.children=[]; this.style={}; this.textContent=""; }
  get firstChild(){ return this.children[0]; }
  set textContent(value){ this.children=[]; this.text=value; }
  get textContent(){ return this.text; }
  contains(child){ return this.children.includes(child); }
  append(...children){ children.forEach(x=>x.parentNode=this);this.children.push(...children); }
  appendChild(child){ this.append(child); }
  replaceChildren(...children){this.children=[];this.append(...children);}
  querySelector(tag){ return this.children.find(child=>child.tag===tag); }
  remove(){ if(this.parentNode)this.parentNode.children=this.parentNode.children.filter(child=>child!==this); }
  addEventListener(){}
  setAttribute(){}
}
function renderer(api) {
  const code=ui.slice(ui.indexOf("function showVerificationError"),ui.indexOf("function renderDeckPreview()"));
  return vm.runInNewContext(code+"\nupdatePreview",{
    api, state:{}, renderDeckPreview(){}, URLSearchParams, URL, location:{hostname:"example.com"}, setLiveStatus(){},
    document:{createElement:tag=>new Element(tag)}
  });
}
const youtube={id:"a",platform:"youtube",display_name:"A"};
const stage=host=>host.children.at(-1).children[1];
test("Deck and MOD share requests; Deck retains its player on transient errors and removes it offline",async()=>{
  let calls=0, result={status:"live",videoId:"one",privacy:"public",imageUrl:"https://i.ytimg.com/vi/one/hqdefault.jpg"};
  const render=renderer(async()=>{calls++;return result;});
  const mod=new Element(),deck=new Element();
  const refresh=()=>Promise.all([render(mod,[youtube],false),render(deck,[youtube],true)]);
  await refresh();
  assert.equal(calls,1);
  const frame=stage(deck).firstChild;
  assert.equal(frame.tag,"iframe");
  assert.match(frame.src,/embed\/one\?autoplay=1&mute=1&playsinline=1/);
  assert.equal(stage(deck).querySelector("img"),undefined);
  assert.match(stage(mod).firstChild.src,/embed\/one\?autoplay=0/);
  await refresh();
  assert.equal(stage(deck).firstChild,frame);
  result={};
  await refresh();
  assert.equal(stage(deck).firstChild,frame);
  assert.match(deck.children.at(-1).firstChild.textContent,/ERRO/);
  result={status:"live",videoId:"two",privacy:"public",imageUrl:"https://i.ytimg.com/vi/two/hqdefault.jpg"};
  await refresh();
  assert.match(stage(deck).firstChild.src,/embed\/two/);
  result={status:"offline"};
  await refresh();
  assert.equal(stage(deck).children.length,0);
  assert.match(stage(mod).textContent,/OFFLINE/);
});
test("Late responses cannot overwrite a new selection and Twitch uses the provider login",async()=>{
  let finish;
  const render=renderer(path=>path.endsWith("=a")?new Promise(resolve=>{finish=resolve;}):Promise.resolve({status:"live",login:"canonical"}));
  const host=new Element();
  const slow=render(host,[youtube],false);
  await render(host,[{id:"b",platform:"twitch",login:"old"}],false);
  finish({status:"live",videoId:"stale"});
  await slow;
  assert.match(stage(host).firstChild.src,/channel=canonical/);
});

test("A YouTube live that disallows iframe playback never creates a player; Twitch and later allowed playback are independent",async()=>{
  let yt={status:"live",videoId:"private",embeddable:false};
  const render=renderer(path=>Promise.resolve(path.endsWith("=a")?yt:{status:"live",login:"canonical"}));
  const youtubeHost=new Element(),twitchHost=new Element();
  await Promise.all([render(youtubeHost,[youtube],false),render(twitchHost,[{id:"b",platform:"twitch",login:"old"}],false)]);
  assert.equal(stage(youtubeHost).querySelector("iframe"),undefined);
  assert.equal(stage(youtubeHost).firstChild.children[0].href,"https://www.youtube.com/watch?v=private");
  assert.match(stage(twitchHost).firstChild.src,/channel=canonical/);
  yt={status:"live",videoId:"allowed",embeddable:true};
  await render(youtubeHost,[youtube],false);
  assert.ok(stage(youtubeHost).firstChild.src.includes("/embed/allowed"));
  assert.match(stage(youtubeHost).firstChild.src,/playsinline=1/);
});

test("Provider-declared private/embedded status survives authenticated YouTube discovery",async()=>{
  const find=lookup(async()=>({items:[{id:"test",snippet:{channelId:"owner"},status:{privacyStatus:"private"},contentDetails:{enableEmbed:false}}]}));
  const data=await find({accountId:"owner"},{provider_id:"owner"});
  assert.equal(data.embeddable,false);assert.equal(data.privacy,"private");
});

test("An expired YouTube connection preserves Twitch and the user's saved YouTube selection",async()=>{
  const fn=server.slice(server.indexOf("async function getNativeChannels("),server.indexOf("async function saveNativeChannel("));
  const rows=[
    {kind:"twitch",label:"twitch",public_value:"1",secret_ciphertext:"fixture",notes:'{"accountId":"1"}'},
    {kind:"youtube",label:"youtube",public_value:"123",secret_ciphertext:"fixture",notes:'{"accountId":"123"}'},
    {kind:"other",id:"yt-row",label:"CHANNEL own-youtube",public_value:"123",notes:'{"id":"own-youtube","platform":"youtube","display_name":"YouTube"}'},
  ];
  const get=vm.runInNewContext(fn+";getNativeChannels",{
    allStudioConnections:async()=>rows,nativePlatformLabel:x=>x,nativeModLabel:x=>x,
    getNativePlatform:async(_,platform)=>{
      if(platform==="youtube")throw Error("Falha ao renovar autorização");
      return {accountId:"1",accountName:"Streamer",accountLogin:"canonical"};
    },
    stableChannelUuid:()=> "own-twitch",saveOtherConnection:async()=>({id:"twitch-row"}),
    kickDeck:{channel:()=>null},
    console:{warn(){}}
  });
  const result=await get({id:"owner"});
  assert.equal(result.length,2);
  assert.equal(result.find(c=>c.platform==="youtube").id,"own-youtube");
  assert.equal(result.find(c=>c.platform==="twitch").login,"canonical");
  assert.ok(result.every(c=>c.is_owner===true));
});

test("Private YouTube streams have no Deck player or thumbnail",async()=>{
  const render=renderer(async()=>({status:"live",videoId:"private",privacy:"private",imageUrl:"https://i.ytimg.com/vi/private/hqdefault.jpg"}));
  const host=new Element();
  await render(host,[youtube],true);
  assert.equal(stage(host).querySelector("iframe"),undefined);
  assert.equal(stage(host).querySelector("img"),undefined);
  assert.match(stage(host).firstChild.textContent,/Live privada/);
});
test("Twitch Deck opens muted, keeps its player across thumbnail changes and validates optional images",async()=>{
  const channel={id:"tw",platform:"twitch",login:"fixture"};
  let data={status:"live",login:"fixture",imageUrl:"https://static-cdn.jtvnw.net/previews-ttv/live_user_fixture-640x360.jpg"};
  const render=renderer(async()=>data);
  const host=new Element();
  await render(host,[channel],true);
  const frame=stage(host).querySelector("iframe");
  const url=new URL(frame.src);
  assert.equal(url.origin,"https://player.twitch.tv");
  assert.equal(url.searchParams.get("channel"),"fixture");
  assert.equal(url.searchParams.get("parent"),"example.com");
  assert.equal(url.searchParams.get("muted"),"true");
  assert.equal(url.searchParams.get("autoplay"),"true");
  assert.equal(stage(host).querySelector("img"),undefined);
  for(let i=0;i<20;i++){
    data={...data,imageUrl:"https://static-cdn.jtvnw.net/preview-"+i+".jpg"};
    await render(host,[channel],true);
    assert.equal(stage(host).querySelector("iframe"),frame);
  }
  const toggle=host.firstChild.children.at(-1);
  assert.equal(toggle.textContent,"Ver miniatura");
  toggle.onclick();
  await render(host,[channel],true);
  assert.match(stage(host).querySelector("img").src,/bls_frame=/);
  assert.equal(stage(host).querySelector("iframe"),undefined);
  data={...data,imageUrl:"https://static-cdn.jtvnw.net.invalid/preview.jpg"};
  await render(host,[channel],true);
  assert.equal(stage(host).querySelector("img"),undefined);
  assert.equal(stage(host).querySelector("iframe"),undefined);
});

test("Kick starts muted in the Deck only and resets after offline",async()=>{
  const channel={id:"k",platform:"kick",login:"fixture"};
  let status="live";
  const render=renderer(async()=>({status}));
  const deck=new Element(),mod=new Element();
  const refresh=()=>Promise.all([render(deck,[channel],true),render(mod,[channel],false)]);
  await refresh();
  assert.equal(stage(deck).firstChild.src,"https://player.kick.com/fixture?muted=true&autoplay=true");
  assert.equal(stage(mod).querySelector("iframe"),undefined);
  deck.firstChild.children.at(-1).onclick();
  await refresh();
  assert.equal(stage(deck).querySelector("iframe"),undefined);
  status="offline";await refresh();
  status="live";await refresh();
  assert.equal(stage(deck).firstChild.tag,"iframe");
});
