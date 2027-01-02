(function installBobLostStudioModCenter(global) {
  "use strict";

  function createWorkspace(makePage) {
    const page = makePage("modcenter", "MOD CENTER", "Central de canais, prévia ao vivo e moderação.");
    page.classList.add("module-dashboard-page","modcenter-dashboard-page");
    const shell=document.createElement("div");shell.className="module-dashboard modcenter-module";
    shell.innerHTML='<aside class="module-sidebar" aria-label="Menu MOD CENTER"><div class="module-sidebar-heading"><span class="module-mark modcenter-mark">MC</span><div><b>MOD CENTER</b><small>COMMUNITY CONTROL</small></div></div><div class="module-sidebar-label">GERENCIAMENTO</div><nav class="module-sidebar-nav"><button type="button" class="module-side-link active" data-mod-view="live" data-mod-tab="live"><span>▣</span><span>Prévia / Chat</span></button></nav><div class="module-sidebar-foot"><span class="module-status-dot"></span> TWITCH + YOUTUBE</div></aside><div class="module-main"><header class="module-main-header"><div><span class="module-kicker">BOB LOST STUDIO / MOD CENTER</span><h2 id="modCenterModuleTitle">Prévia ao vivo</h2><p id="modCenterModuleDescription">Acompanhe a transmissão e selecione o canal monitorado.</p></div><button type="button" class="secondary module-refresh" id="modCenterRefreshTop">↻ Atualizar</button></header><section class="module-view modcenter-live-chat-view" data-mod-panel="live"></section></div></div>';
    page.appendChild(shell);
    // A interface completa é renderizada localmente no Studio e usa os proxies autenticados do servidor.
    const panel = document.createElement("section");
    panel.className = "panel";
    panel.innerHTML = '<div class="row" style="justify-content:space-between;align-items:center;gap:10px;flex-wrap:wrap"><div><h2>PRÉVIA DA TRANSMISSÃO</h2><p class="small" id="modCenterLiveStatus">Carregando canais…</p></div><button type="button" class="secondary" id="modCenterRefresh">Atualizar</button></div><label class="small" for="modCenterChannel">CANAL DA PRÉVIA AO VIVO</label><div class="preview-picker"><select id="modCenterChannel"></select><div id="modLiveSwitch" class="live-switch" role="group" aria-label="Plataforma da prévia"></div></div><div class="modcenter-player-area"><div id="modCenterPlayer" style="width:100%;aspect-ratio:16/9;background:#050b0d;border-radius:12px;overflow:hidden;display:grid;place-items:center;color:#91a2aa">Aguardando canal conectado</div></div>';
    shell.querySelector('[data-mod-panel="live"]').appendChild(panel);
    const liveView=shell.querySelector('[data-mod-panel="live"]');
    const chatHost=document.createElement("div");chatHost.className="modcenter-chat-host";chatHost.setAttribute("aria-label","Chat unificado");
    liveView.appendChild(chatHost);
    shell.querySelector("#modCenterRefreshTop").addEventListener("click",()=>{void loadChannels({preserveModPreview:true});});

    const channelSelect = panel.querySelector("#modCenterChannel");
    const status = panel.querySelector("#modCenterLiveStatus");
    const player = panel.querySelector("#modCenterPlayer");
    const refreshButton = panel.querySelector("#modCenterRefresh");
    const expand = document.createElement("button");
    expand.type="button";expand.className="secondary modcenter-expand";expand.textContent="Expandir prévia";expand.setAttribute("aria-expanded","false");
    refreshButton.before(expand);
    const setExpanded=(expanded)=>{
      panel.classList.toggle("modcenter-preview-expanded",expanded);
      expand.textContent=expanded?"Voltar à prévia / chat":"Expandir prévia";
      expand.setAttribute("aria-expanded",String(expanded));
      if(!expanded&&panel.hasAttribute("popover")){
        if(panel.matches(":popover-open"))panel.hidePopover();
        panel.removeAttribute("popover");
      }
    };
    expand.addEventListener("click",()=>{
      const expanded=expand.getAttribute("aria-expanded")!=="true";
      setExpanded(expanded);
      if(expanded&&typeof panel.showPopover==="function"){
        panel.setAttribute("popover","auto");
        try{panel.showPopover();}catch{panel.removeAttribute("popover");}
      }
    });
    panel.addEventListener("toggle",event=>{if(event.newState==="closed"&&!panel.matches(":popover-open"))setExpanded(false);});
    new MutationObserver(()=>{
      if(page.classList.contains("hidden")||liveView.hidden)setExpanded(false);
      syncModPlayback();
    }).observe(page,{attributes:true,attributeFilter:["class"]});
    new MutationObserver(()=>{if(liveView.hidden)setExpanded(false);syncModPlayback();}).observe(liveView,{attributes:true,attributeFilter:["hidden"]});

    const state = {
      channels: [], deckChannels: [], selectedPreview: "", selectedPreviewIds: [], messages: [], socket: null, queue: [],
      persistTimer: 0, pollTimers: new Map(), pageTokens: new Map(), liveTimer: 0,
      chatLives:new Map(), chatChecks:new Map(), mounts: [], deckChannelIds: [], stopped: false, paused: false,kickStreams:new Map(),kickHealth:new Map(),kickRendered:new Map()
    };

    async function api(path, options) {
      const response = await fetch(path, {
        credentials: "same-origin", cache: "no-store",
        headers: { "Content-Type": "application/json", ...(options && options.headers || {}) },
        ...(options || {})
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw Object.assign(new Error(data.message || data.error || "Falha ao acessar o MOD CENTER."),{status:response.status});
      return data;
    }
function channelPackages(channels){
 const groups=new Map();
 for(const channel of channels){
  const custom=String(channel.custom_name||"").trim(),normalized=custom.toLocaleLowerCase();
  const key=normalized?"package:"+normalized:"channel:"+channel.id;
  if(!groups.has(key))groups.set(key,{key,name:custom||channel.display_name||channel.login||"Canal",channels:[]});
  groups.get(key).channels.push(channel);
 }
 return Array.from(groups.values()).map(group=>({...group,channels:group.channels.sort((a,b)=>a.platform.localeCompare(b.platform))}));
}
function packageLabel(group){
 const platforms=Array.from(new Set(group.channels.map(channel=>platformName(channel.platform))));
 return group.name+(platforms.length?" · "+platforms.join(" + "):"");
}
    function selectedPreviewChannels() {
      const selected=new Set(state.selectedPreviewIds||[]);
      return state.channels.filter(channel=>selected.has(channel.id));
    }
    function selectedPreviewChannel() { return selectedPreviewChannels()[0]||null; }
    function selectedChatChannels(){
      const base=selectedPreviewChannels(),own=ownedChannels();
      if(!base.some(c=>own.some(o=>o.id===c.id)))return base.filter(c=>!c.previewOnly);
      return Array.from(new Map([...base,...own].map(c=>[c.id,c])).values()).filter(c=>!c.previewOnly);
    }

    function deckKey(scoped=true){
      const ids=ownedChannels().map(c=>[c.platform,String(c.id)]).sort();
      return "bls.deck.v1."+JSON.stringify([location.pathname,ids])+(scoped&&state.deckScope?"."+state.deckScope:"");
    }
    function deckOptions(input){
      const ids=ownedChannels().map(c=>String(c.id));
      const chat=Array.isArray(input?.chat)?ids.filter(id=>input.chat.includes(id)):ids;
      const kickIds=ownedChannels().filter(c=>c.platform==="kick").map(c=>String(c.id));
      return {preview:ids.includes(input?.preview)?input.preview:String(ownedChannels().find(c=>c.platform==="twitch")?.id??ids[0]??""),chat,
        emotes:input?.emotes!==false,badges:input?.badges!==false,time:input?.time===true,scroll:input?.scroll!==false,...(kickIds.length&&input?.kickChatInitialized===true?{kickChatInitialized:true}:{})};
    }
    function setLegacyDeckSelection(raw){
      let ids;
      try{ids=JSON.parse(raw);}catch{}
      state.previousSelection=Array.isArray(ids)?ids.map(String):undefined;
    }
    function restoreDeck(remote){
      let value;
      try{
        value=JSON.parse(localStorage.getItem(deckKey()));
        if(!value&&!remote&&state.deckScope){
          const older=JSON.parse(localStorage.getItem(deckKey(false)));
          if(older){
            value=deckOptions(older);
            localStorage.setItem(deckKey(),JSON.stringify(value));
          }
        }
      }catch{}
      if(!value&&remote?.options&&remote.revision===null)value=deckOptions(remote.options);
      if(remote?.revision&&remote.options&&remote.revision!==value?.revision){
        value={...deckOptions(remote.options),revision:remote.revision};
        try{localStorage.setItem(deckKey(),JSON.stringify(value));}catch{}
      }
      state.deckRevision=value?.revision;
      const legacy=Array.isArray(state.previousSelection)?[...new Set([...state.previousSelection,...ownedChannels().filter(c=>c.platform==="kick").map(c=>String(c.id))])]:undefined;
      state.deckOptions=deckOptions(value??{chat:legacy});
      const kickIds=ownedChannels().filter(c=>c.platform==="kick").map(c=>String(c.id));
      if(kickIds.length&&!state.deckOptions.kickChatInitialized){
        state.deckOptions={...state.deckOptions,chat:[...new Set([...state.deckOptions.chat,...kickIds])],kickChatInitialized:true};
        try{localStorage.setItem(deckKey(),JSON.stringify({...state.deckOptions,revision:state.deckRevision}));}catch{}
      }
      state.deckChannelIds=state.deckOptions.chat;
    }
    function saveDeck(input,scope){
      if(scope!==deckKey()||!state.deckChannels.length)throw new Error("Os canais mudaram. Reabra as configurações.");
      const options=deckOptions({...input,kickChatInitialized:true});
      try{localStorage.setItem(scope,JSON.stringify({...options,revision:state.deckRevision}));}catch{}
      state.deckOptions=options;
      state.deckChannelIds=options.chat;
      renderMessages();
      void renderDeckPreview();
      void refreshChatLive();
      void loadHistory();
    }
    async function syncDeck(input,scope,revision=state.deckRevision??null){
      if(scope!==deckKey()||!state.deckScope)throw new Error("Atualize os canais antes de salvar.");
      const account=state.deckScope;
      const result=await api("/api/mod-center/deck",{method:"POST",body:JSON.stringify({scope:account,revision,options:deckOptions({...input,kickChatInitialized:true})})});
      if(scope!==deckKey()||!result?.saved||!result.deck?.revision)throw new Error("Atualize o MOD CENTER para conferir as escolhas.");
      state.deckRevision=result.deck.revision;
      saveDeck(result.deck.options,scope);
      return result.deck.revision;
    }
    function ownedChannels(){const order={twitch:0,youtube:1,kick:2};return state.deckChannels.slice().sort((a,b)=>(order[a.platform]??3)-(order[b.platform]??3));}
    function setLiveStatus(message) { status.textContent = message; }
    function setChatStatus(message) {
      for(const mount of state.mounts){const target=mount.querySelector("[data-mod-chat-status]");if(target)target.textContent=message;}
    }
    function setStatus(message) { setLiveStatus(message); setChatStatus(message); }
    function addMessages(incoming) {
      const byId = new Map(state.messages.map(message => [message.studio_channel_id + ":" + message.provider_message_id, message]));
      for (const message of incoming) byId.set(message.studio_channel_id + ":" + message.provider_message_id, message);
      state.messages = Array.from(byId.values()).sort((a, b) => String(a.received_at).localeCompare(String(b.received_at))).slice(-500);
      renderMessages();
    }
    function twitchPieces(text,tag){
      if(!tag||typeof tag!=="string"||tag.length>512)return [text];
      const points=Array.from(text),spans=[];
      for(const group of tag.split("/")){
        const match=/^([a-zA-Z0-9_-]{1,80}):(\d{1,4}-\d{1,4}(?:,\d{1,4}-\d{1,4})*)$/.exec(group);
        if(!match)return [text];
        for(const pair of match[2].split(",")){
          const [start,end]=pair.split("-").map(Number);
          if(start<=end&&end<points.length&&end-start<64)spans.push({id:match[1],start,end});
        }
      }
      const pieces=[];
      let cursor=0;
      for(const {id,start,end} of spans.sort((a,b)=>a.start-b.start).slice(0,32)){
        if(start<cursor)continue;
        const name=points.slice(start,end+1).join("");
        if(/\s/.test(name))continue;
        if(start>cursor)pieces.push(points.slice(cursor,start).join(""));
        pieces.push({id,name});
        cursor=end+1;
      }
      pieces.push(points.slice(cursor).join(""));
      return pieces;
    }
    function kickPieces(text){
      const pieces=[];let cursor=0,count=0;
      const tokens=/\[emote:([0-9]{1,16}):([^\[\]\s:]{1,80})\]/gu;
      for(const match of text.matchAll(tokens)){
        if(count>=32)break;
        if(match.index>cursor)pieces.push(text.slice(cursor,match.index));
        pieces.push({id:match[1],name:match[2]});
        cursor=match.index+match[0].length;count++;
      }
      pieces.push(text.slice(cursor));return pieces;
    }
    // Avoid repeatedly asking the CDN for an animated variant which isn't available.
    // Short-lived cache: network failures must not permanently disable animations.
    const staticTwitchEmotes=new Map();
    function drawChatText(element,message,emotes){
      const text=String(message.content||""),platform=message.platform;
      if(!emotes){element.textContent=text;return;}
      const pieces=platform==="kick"?kickPieces(text):platform==="twitch"?twitchPieces(text,message.emotes):[text];
      for(const piece of pieces){
        if(typeof piece==="string"){element.append(piece);continue;}
        const image=document.createElement("img");
        image.alt=piece.name;image.title=piece.name;
        image.loading="lazy";image.referrerPolicy="no-referrer";
        image.style.cssText="display:inline-block;vertical-align:middle;height:1.65em;width:auto;max-width:5em";
        if(platform==="kick"){
          // Kick's public emote CDN resolves the numeric ID to its original PNG/GIF.
          image.addEventListener("error",()=>image.replaceWith(document.createTextNode(piece.name)),{once:true});
          image.src="https://files.kick.com/emotes/"+piece.id+"/fullsize";
        }else{
          const base="https://static-cdn.jtvnw.net/emoticons/v2/"+piece.id;
          const cachedStatic=(staticTwitchEmotes.get(piece.id)||0)>Date.now();
          let fallback=cachedStatic;
          image.addEventListener("error",()=>{
            if(!fallback){fallback=true;image.src=base+"/static/dark/1.0";return;}
            image.replaceWith(document.createTextNode(piece.name));
          });
          image.addEventListener("load",()=>{
            if(!fallback||cachedStatic)return;
            staticTwitchEmotes.delete(piece.id);staticTwitchEmotes.set(piece.id,Date.now()+5*60_000);
            while(staticTwitchEmotes.size>256)staticTwitchEmotes.delete(staticTwitchEmotes.keys().next().value);
          },{once:true});
          image.src=base+(fallback?"/static":"/animated")+"/dark/1.0";
        }
        element.appendChild(image);
      }
    }
    function reconcileChatList(list,desired){
      const keep=new Set(desired);
      for(const node of Array.from(list.children))if(!keep.has(node))node.remove();
      desired.forEach((node,index)=>{if(list.children[index]!==node)list.insertBefore(node,list.children[index]||null);});
    }
    function renderMessages() {
      const channelMap = new Map(state.channels.map(channel => [channel.id, channel]));
      for(const mount of state.mounts){
        const list=mount.querySelector("[data-mod-chat-list]");if(!list)continue;
        const previousScroll=list.scrollTop;
        const readingHistory=mount.dataset.scope==="modcenter"&&list.scrollHeight-list.clientHeight-previousScroll>32;
        if(!state.messages.length){list.replaceChildren();const empty=document.createElement("p");empty.className="small";empty.textContent="Aguardando mensagens da transmissão ao vivo…";list.appendChild(empty);continue;}
        const channelFilter=mount.querySelector("[data-mod-chat-channel]")?.value||"all";
        const scope=mount.dataset.scope||"modcenter";
        const prefs=scope==="deck"?state.deckOptions:null;
        const allowedIds=scope==="deck"?state.deckChannelIds:selectedChatChannels().map(c=>String(c.id));
        const visibleMessages=state.messages.filter(message=>allowedIds.includes(String(message.studio_channel_id))&&(scope==="deck"||channelFilter==="all"||message.studio_channel_id===channelFilter));
        if(!visibleMessages.length){list.replaceChildren();const empty=document.createElement("p");empty.className="small";empty.textContent="Nenhuma mensagem neste canal ainda.";list.appendChild(empty);continue;}
        const kickVisible=visibleMessages.filter(message=>channelMap.get(message.studio_channel_id)?.platform==="kick");
        if(kickVisible.length&&state.kickRendered.get(scope)!==kickVisible.at(-1)?.provider_message_id){state.kickRendered.set(scope,kickVisible.at(-1)?.provider_message_id);console.info("[BobLostKick] message_rendered",scope,kickVisible.length);}
        // Keep unchanged chat nodes mounted, so GIFs don't restart on another message/poll.
        const prior=new Map(Array.from(list.children).filter(node=>node.dataset.chatKey).map(node=>[node.dataset.chatKey,node])),desired=[];
        for(const message of visibleMessages.slice(-250)){
          const channel=channelMap.get(message.studio_channel_id);
          const key=JSON.stringify([message.studio_channel_id,message.provider_message_id]);
          const signature=JSON.stringify([message,channel?.platform,channel?.custom_name,channel?.display_name,channel?.login,channel?.modBan,channel?.modDelete,prefs?.badges,prefs?.emotes,prefs?.time,mount.dataset.readOnly]);
          const previous=prior.get(key);
          if(previous&&previous._chatSignature===signature){desired.push(previous);continue;}
          const item=document.createElement("article");item.dataset.chatKey=key;item._chatSignature=signature;
          item.dataset.platform=channel?.platform||message.platform||"";
          item.style.cssText="display:grid;grid-template-columns:minmax(0,1fr) auto;gap:8px;padding:9px 10px;border-bottom:1px solid rgba(145,162,170,.14);font-size:13px";
          const body=document.createElement("div"),meta=document.createElement("div");meta.style.cssText="display:flex;gap:7px;align-items:center;flex-wrap:wrap;font-size:10px;color:#91a2aa";
          const platform=document.createElement("span");const isTwitch=channel?.platform==="twitch",isKick=channel?.platform==="kick";platform.textContent=isKick?"K":isTwitch?"▣":channel?"▶":"•";platform.title=isKick?"Kick":platformName(channel?.platform);platform.style.cssText="display:inline-flex;align-items:center;gap:4px;padding:2px 6px;border-radius:5px;background:"+(isKick?"#53fc1824":isTwitch?"#9147ff24":"#ff303024")+";color:"+(isKick?"#a0fa7e":isTwitch?"#bf9aff":"#ff7777")+";font-weight:800;letter-spacing:.02em";
          const channelName=document.createElement("span");channelName.textContent=channel?(channel.custom_name||channel.display_name||channel.login):"";meta.append(platform,channelName);
          if(prefs?.time&&message.received_at){
            const date=new Date(message.received_at);
            if(Number.isFinite(date.getTime())){
              const time=document.createElement("time");
              time.dateTime=date.toISOString();
              time.textContent=date.toLocaleTimeString("pt-BR",{hour:"2-digit",minute:"2-digit"});
              meta.appendChild(time);
            }
          }
          const author=document.createElement("strong");author.textContent=message.author_name||"Usuário";
          const authorLine=document.createElement("div");authorLine.style.cssText="display:flex;align-items:center;gap:5px;flex-wrap:wrap;margin-top:3px";authorLine.appendChild(author);
          const badgeNames={broadcaster:"TRANSMISSOR",moderator:"MOD",vip:"VIP",subscriber:"SUB",founder:"FUNDADOR",premium:"PREMIUM",member:"MEMBRO",owner:"DONO",verified:"VERIFICADO",bits:"BITS"};
          const badges=prefs?.badges!==false&&Array.isArray(message.badges)?message.badges:[];for(const badge of badges){const key=String(badge.name||badge.type||"").toLowerCase();const chip=document.createElement("span");chip.textContent=badgeNames[key]||String(badge.label||key||"").toUpperCase();if(key==="subscriber"&&badge.version)chip.textContent+=" "+badge.version+"M";if(key==="bits"&&badge.version)chip.textContent+=" "+badge.version;chip.style.cssText="padding:1px 5px;border-radius:4px;background:"+(isTwitch?"#6441a522":"#d9302522")+";color:"+(isTwitch?"#d0b8ff":"#ffaaa5")+";font-size:9px;font-weight:800";authorLine.appendChild(chip);}
          if(prefs?.badges!==false&&message.bits&&!badges.some(b=>String(b.name)==="bits")){const chip=document.createElement("span");chip.textContent="BITS "+message.bits;chip.style.cssText="padding:1px 5px;border-radius:4px;background:#6441a522;color:#d0b8ff;font-size:9px;font-weight:800";authorLine.appendChild(chip);}
          const content=document.createElement("p");content.style.cssText="margin:3px 0 0;white-space:pre-wrap;overflow-wrap:anywhere";drawChatText(content,{...message,platform:channel?.platform||message.platform},prefs?.emotes!==false);body.append(meta,authorLine,content);
          if(scope==="modcenter" && mount.dataset.readOnly==="false" && (channel?.platform!=="kick"||channel?.modBan||channel?.modDelete)){const actions=document.createElement("div");actions.style.cssText="display:flex;flex-wrap:wrap;gap:4px;align-self:start";const remove=document.createElement("button");remove.type="button";remove.className="secondary";remove.textContent="Excluir";remove.title="Excluir mensagem na plataforma";remove.style.cssText="padding:4px 7px";remove.addEventListener("click",()=>removeMessage(message));if(channel?.platform!=="kick"||channel?.modDelete)actions.appendChild(remove);if(message.author_platform_id&&(channel?.platform!=="kick"||channel?.modBan)){for(const [label,action] of [["Timeout","timeout"],["Banir","ban"]]){const control=document.createElement("button");control.type="button";control.className="secondary";control.textContent=label;control.style.cssText="padding:4px 7px";control.addEventListener("click",()=>moderateMessage(message,action));actions.appendChild(control);}}item.append(body,actions);}
          else item.append(body);
          desired.push(item);
        }
        reconcileChatList(list,desired);
        list.scrollTop=prefs?.scroll===false||readingHistory?previousScroll:list.scrollHeight;
      }
    }
    let channelRevision=0;
    function chatChannels(){
      const selected=new Set([...selectedChatChannels().map(c=>c.id),...state.deckChannelIds]);
      return state.channels.filter(c=>selected.has(c.id)&&!c.previewOnly);
    }
    function pruneInactiveChat(){
      const active=new Set(chatChannels().map(c=>c.id));
      for(const id of state.chatLives.keys())if(!active.has(id)){state.chatLives.delete(id);clearChatChannel(id);}
    }
    function clearChatChannel(id){
      state.messages=state.messages.filter(m=>m.studio_channel_id!==id);
      state.queue=state.queue.filter(m=>m.channelId!==id);
      state.pageTokens.delete(id);
      renderMessages();
    }
    function nextChatCheck(id){const n=(state.chatChecks.get(id)||0)+1;state.chatChecks.set(id,n);return n;}
    function applyChatSession(channel,data){
      const old=state.chatLives.get(channel.id),id=String(data?.streamId||"");
      const next=(data?.live===true||data?.status==="live")&&id?{id,start:Date.parse(data.startedAt||"")}:null;
      if(old?.id!==next?.id||(!next&&old)){
        clearChatChannel(channel.id);
      }
      if(next)state.chatLives.set(channel.id,next);else state.chatLives.delete(channel.id);
      return next;
    }
    function messageInLive(channel,time){
      const live=state.chatLives.get(channel.id),stamp=Date.parse(time||"");
      return Boolean(live&&Number.isFinite(stamp)&&(!Number.isFinite(live.start)||stamp>=live.start));
    }
    async function loadHistory() {
      const revision=channelRevision;
      const channels=chatChannels();
      const results=await Promise.allSettled(channels.map(async channel=>{
        const check=nextChatCheck(channel.id);
        const data=await api("/api/mod-center/chat/messages?"+new URLSearchParams({channelId:channel.id,limit:"500"}));
        if(revision!==channelRevision||state.chatChecks.get(channel.id)!==check)return;
        const live=applyChatSession(channel,data);
        if(live)addMessages((data.messages||[]).filter(message=>messageInLive(channel,message.received_at)).map(message=>({...message,studio_channel_id:channel.id})));
      }));
      if(revision!==channelRevision)return;
      if(results.some(r=>r.status==="rejected"))setChatStatus("Não foi possível atualizar todos os chats ao vivo.");
    }
    async function refreshChatLive(){
      const revision=channelRevision;
      pruneInactiveChat();
      await Promise.allSettled(chatChannels().filter(c=>c.platform!=="youtube").map(async channel=>{
        const check=nextChatCheck(channel.id);
        try{
          const data=await verifyLive(channel);
          if(revision===channelRevision&&state.chatChecks.get(channel.id)===check)applyChatSession(channel,data);
        }catch{
          if(revision===channelRevision&&state.chatChecks.get(channel.id)===check)applyChatSession(channel,null);
        }
      }));
    }
    function showVerificationError(stage,channel,message,retryAction=refreshLive){stage.replaceChildren();const text=document.createElement("div");text.textContent="ERRO DE VERIFICAÇÃO • "+String(message||"Não foi possível confirmar o status.");stage.appendChild(text);const retry=document.createElement("button");retry.type="button";retry.className="secondary";retry.textContent="↻ Tentar novamente";retry.addEventListener("click",()=>{void retryAction();});stage.appendChild(retry);}
function platformName(platform){
 return ({twitch:"Twitch",youtube:"YouTube",kick:"Kick",recording:"Gravação"})[platform]||"Canal";
}
    const pendingLive = new Map();
    const previews = new Map();
    if (document.querySelector?.('meta[name="bls-studio-native-live"][content="1"]')) {
      state.deckRecordingChoice = { id: "@local-recording", platform: "recording" };
    }
    let deckRecordingSnapshot = null;

    function selectDeckRecording(selected) {
      if (state.deckRecordingSelected === selected) return;
      state.deckRecordingSelected = selected;
      deckRecordingSnapshot = null;
      if (!selected) {
        const view = previews.get(state.deckPreviewHost);
        if (view?.recording) renderDeckRecordingCard(view.cards[0]);
      }
      window.dispatchEvent(new CustomEvent("bls-deck-recording-preview-choice", { detail: selected }));
    }

    function renderDeckRecordingCard(item) {
      if (!item) return;
      const { label, stage } = item;
      const status = deckRecordingSnapshot?.state;
      const frame = status === "recording" ? deckRecordingSnapshot.frame : "";
      const title = "GRAVAÇÃO • PRÉVIA SEM ÁUDIO";
      if (label.textContent !== title) label.textContent = title;
      if (typeof frame === "string" && frame.length <= 12_000 && /^\/9j\/[A-Za-z0-9+/]+={0,2}$/.test(frame)) {
        const src = "data:image/jpeg;base64," + frame;
        if (!item.recordingImage || !stage.contains(item.recordingImage)) {
          const image = document.createElement("img");
          image.alt = "Prévia sem áudio da gravação no outro celular";
          image.style.cssText = "width:100%;height:100%;object-fit:contain;display:block";
          item.recordingImage = image;
          stage.replaceChildren(image);
        }
        if (item.recordingImage.getAttribute("src") !== src) item.recordingImage.src = src;
        return;
      }
      item.recordingImage?.removeAttribute("src");
      item.recordingImage = null;
      const message = status === "stopping" ? "Aguardando o outro celular salvar…"
        : status === "saved" ? "Gravação salva no outro celular."
        : status === "failed" ? "O outro celular não conseguiu salvar a gravação."
        : status === "unconfirmed" ? "Sem confirmação. Confira o outro celular."
        : status === "recording" ? "Gravando · aguardando imagem…"
        : "Nenhuma gravação compartilhada. Ative a prévia ao começar a gravar no outro celular.";
      if (stage.textContent !== message || stage.firstElementChild) stage.textContent = message;
    }

    if (state.deckRecordingChoice) window.addEventListener("bls-deck-recording-preview-status", event => {
      if (!state.deckRecordingSelected) return;
      deckRecordingSnapshot = event.detail || null;
      const view = previews.get(state.deckPreviewHost);
      if (view?.recording) renderDeckRecordingCard(view.cards[0]);
    });
    function verifyLive(channel) {
      const key = channel.id;
      if (!pendingLive.has(key)) {
        const request = api("/api/mod-center/live?" + new URLSearchParams({channelId:key}))
          .then(data => {
            if (data.status !== "live" && data.status !== "offline")
              throw new Error(data.message || "Resposta de transmissão inválida.");
            return data;
          })
          .finally(() => { if (pendingLive.get(key) === request) pendingLive.delete(key); });
        pendingLive.set(key, request);
      }
      return pendingLive.get(key);
    }

    function previewSource(channel, data, autoplay=false) {
      if (channel.platform==="kick" && /^[a-z0-9_-]{1,100}$/i.test(channel.login||""))
        return "https://player.kick.com/" + encodeURIComponent(channel.login) + "?muted=true&autoplay=" + autoplay;
      if (channel.platform === "youtube" && /^[\w-]{1,80}$/.test(data.videoId || ""))
        return "https://www.youtube.com/embed/" + encodeURIComponent(data.videoId) + "?autoplay=" + Number(autoplay) + "&mute=1&playsinline=1";
      const login = data.login || channel.login;
      if (channel.platform === "twitch" && /^[a-z0-9_]{1,25}$/i.test(login || ""))
        return "https://player.twitch.tv/?" + new URLSearchParams({
          channel:login, parent:location.hostname, autoplay:String(autoplay), muted:"true"
        });
      throw new Error("Canal ao vivo sem identificador para reprodução.");
    }

    function watchSource(channel, data) {
      if (channel.platform==="kick" && /^[a-z0-9_-]{1,100}$/i.test(channel.login||""))
        return "https://kick.com/" + encodeURIComponent(channel.login);
      if (channel.platform === "youtube" && /^[\w-]{1,80}$/.test(data.videoId || ""))
        return "https://www.youtube.com/watch?" + new URLSearchParams({v:data.videoId});
      const login = data.login || channel.login;
      if (channel.platform === "twitch" && /^[a-z0-9_]{1,25}$/i.test(login || ""))
        return "https://www.twitch.tv/" + encodeURIComponent(login);
      return "";
    }

    // A native OAuth authorization uses the browser session, not WebView
    // cookies. If the provider requires an unavailable popup or age check,
    // let the user open the official channel in that browser without
    // disconnecting/re-authorizing Studio or copying credentials.
    function nativeTwitchViewerAction(item,channel,data,target){
      const cap=typeof window!=="undefined"?window.Capacitor:null;
      const browser=cap?.isNativePlatform?.()&&cap.getPlatform?.()==="android"?cap.Plugins?.Browser:null;
      const url=watchSource(channel,data);
      if(!browser?.open||channel.platform!=="twitch"||!url||!target)return;
      if(!item.viewerAction){
        const control=document.createElement("button");control.type="button";control.className="deck-twitch-size native-twitch-watch";
        control.setAttribute("aria-label","Assistir na Twitch");
        const icon=document.createElement("span");icon.textContent="↗";icon.setAttribute("aria-hidden","true");
        const label=document.createElement("span");label.className="native-twitch-watch-label";label.textContent="Assistir na Twitch";
        control.append(icon,label);
        control.title="Abrir o canal oficial no navegador; a conexão do Studio será mantida.";
        item.viewerAction=control;
      }
      item.viewerAction.onclick=()=>{
        const picker=item.viewerAction.closest?.("details");if(picker)picker.open=false;
        void Promise.resolve().then(()=>browser.open({url})).catch(()=>window.alert("Não foi possível abrir a Twitch. Sua conexão com o Studio não foi alterada."));
      };
      if(item.viewerAction.parentNode!==target)target.appendChild(item.viewerAction);
    }

    function youtubePlaybackError(code) {
      if ([101,150].includes(code)) return "O YouTube não permite reproduzir esta live incorporada.";
      if (code === 100) return "O YouTube não disponibilizou esta live neste player.";
      if (code === 153) return "O YouTube não aceitou a identificação deste player.";
      return "O YouTube não conseguiu reproduzir esta live aqui.";
    }

    function showPlaybackProblem(item,channel,data,message,keepPlayer=false) {
      const {stage}=item;
      if(item.playbackProblem?.parentNode===stage)item.playbackProblem.remove();
      const note=document.createElement("div");
      note.setAttribute("role","status");
      note.style.cssText="padding:5px 8px;background:#101921;color:#fff;border-radius:6px;font-size:12px;text-align:center";
      if(keepPlayer)note.style.cssText+=";position:absolute;inset:auto 4px 4px;z-index:2";
      note.textContent=message;
      const watch=watchSource(channel,data);
      if(watch){
        const link=document.createElement("a");
        link.href=watch;link.target="_blank";link.rel="noopener noreferrer";
        link.style.cssText="display:block;color:inherit;text-decoration:underline";
        link.textContent=channel.platform==="twitch"?"Abrir na Twitch":"Abrir no YouTube";
        note.appendChild(link);
      }
      if(keepPlayer)stage.appendChild(note);else stage.replaceChildren(note);
      item.playbackProblem=note;
    }

    // Keep the same cross-origin player mounted. The Twitch notice belongs to Twitch.
    function fitDeckTwitch(card,label,stage,frame){
      const row=document.createElement("div");
      const toggle=document.createElement("button");
      row.className="deck-twitch-row";
      toggle.type="button";
      toggle.className="deck-twitch-size";
      toggle.textContent="Expandir prévia";
      toggle.setAttribute("aria-expanded","false");
      card.classList.add("deck-twitch-card");
      card.insertBefore(row,stage);
      row.append(label,toggle);
      const fit=()=>{
        const width=stage.clientWidth,height=stage.clientHeight;
        if(!width||!height)return;
        // Give the warning room to wrap and scale both axes together. No cropping.
        const scale=Math.min(1,width/480,height/420);
        frame.style.setProperty("width",Math.max(480,Math.ceil(width/scale))+"px","important");
        frame.style.setProperty("height",Math.max(420,Math.ceil(height/scale))+"px","important");
        frame.style.transformOrigin="top left";
        frame.style.transform="scale("+scale+")";
      };
      const observer=new ResizeObserver(fit);
      observer.observe(stage);
      let expanded=false;
      const close=()=>{
        if(!expanded)return;
        expanded=false;
        if(card.hasAttribute("popover")){
          if(card.matches(":popover-open"))card.hidePopover();
          card.removeAttribute("popover");
        }
        card.classList.remove("deck-twitch-expanded");
        toggle.textContent="Expandir prévia";
        toggle.setAttribute("aria-expanded","false");
        fit();
      };
      const onToggle=event=>{if(event.newState==="closed"&&!card.matches(":popover-open"))close();};
      card.addEventListener("toggle",onToggle);
      toggle.addEventListener("click",()=>{
        if(expanded){close();return;}
        expanded=true;
        card.classList.add("deck-twitch-expanded");
        if(typeof card.showPopover==="function"){
          card.setAttribute("popover","auto");
          try{card.showPopover();}catch{card.removeAttribute("popover");}
        }
        toggle.textContent="Voltar ao Deck";
        toggle.setAttribute("aria-expanded","true");
        fit();
      });
      fit();
      return ()=>{
        observer.disconnect();
        card.removeEventListener("toggle",onToggle);
        close();
        card.classList.remove("deck-twitch-card");
        row.replaceWith(label);
      };
    }

    function fitPlayerViewport(stage, frame, minWidth, minHeight) {
      if(typeof ResizeObserver!=="function")return null;
      const fit=()=>{
        const width=stage.clientWidth,height=stage.clientHeight;
        if(!width||!height)return;
        const scale=Math.min(1,width/minWidth,height/minHeight);
        frame.style.setProperty("width",Math.ceil(width/scale)+"px","important");
        frame.style.setProperty("height",Math.ceil(height/scale)+"px","important");
        frame.style.transformOrigin="top left";
        frame.style.transform="scale("+scale+")";
      };
      const observer=new ResizeObserver(fit);observer.observe(stage);fit();
      return ()=>observer.disconnect();
    }

    // Load the official API only for a verified live channel.
    const playerScripts=new Map();
    let playerSerial=0;
    function deckPlayerAPI(platform){
      if(!document.head||platform==="kick")return null;
      const get=()=>platform==="twitch"?(window.Twitch?.Embed||window.Twitch?.Player):window.YT?.Player;
      if(get())return get();
      if(playerScripts.has(platform))return playerScripts.get(platform);
      const pending=new Promise(resolve=>{
        const script=document.createElement("script");
        // Twitch.Embed, with layout:"video", is Twitch's documented viewer sign-in
        // surface. This is not the Studio's Twitch API OAuth session.
        script.src=platform==="twitch"?"https://embed.twitch.tv/embed/v1.js":"https://www.youtube.com/iframe_api";
        const finish=()=>{
          clearInterval(check);clearTimeout(deadline);script.onerror=null;
          const api=get();
          if(!api)script.remove();
          resolve(api||null);
        };
        const check=setInterval(()=>{if(get())finish();},50);
        const deadline=setTimeout(finish,2500);
        script.onerror=finish;
        document.head.appendChild(script);
      });
      playerScripts.set(platform,pending);
      pending.then(()=>playerScripts.delete(platform));
      return pending;
    }
    function previewLock(player,twitch,button){
      let locked=true,active=true;
      const write=()=>twitch?player.setMuted(locked):locked?player.mute():player.unMute();
      const sync=()=>{
        if(!active)return;
        try{
          const muted=twitch?player.getMuted():player.isMuted();
          if(locked&&muted!==true)write();
          const icon=locked?(muted===true?"🔇":"…"):(muted?"🔈":"🔊");
          if(button.textContent!==icon)button.textContent=icon;
          button.title=locked?"Liberar áudio da prévia":"Bloquear áudio da prévia";
          button.setAttribute("aria-label",button.title);
          button.setAttribute("aria-pressed",String(locked));
        }catch{button.textContent="⚠";button.title="Não foi possível verificar o áudio da prévia";button.setAttribute("aria-label",button.title);}
      };
      button.disabled=false;
      button.onclick=()=>{
        locked=!locked;
        try{write();}catch{locked=true;}
        sync();
      };
      sync();
      const timer=setInterval(sync,350);
      const dispose=()=>{active=false;clearInterval(timer);button.onclick=null;};
      dispose.sync=sync;
      return dispose;
    }
    function mountDeckPlayer(Player,channel,data,item,frame,deck=true){
      const {card,label,stage}=item;
      const twitch=channel.platform==="twitch";
      const button=document.createElement("button");
      button.type="button";
      button.className="deck-twitch-size deck-preview-audio";
      button.disabled=true;
      button.textContent="…";
      button.title="Aguardando o player da prévia";
      button.setAttribute("aria-label",button.title);
      let player,instance,unlock,unfit,disposed=false,loaded=false,deadline,suspended=false,wasPlaying=false,playingNow=false;
      // Keep the consent dialog and the player's own controls accessible on mobile.
      const blocked=()=>{
        if(disposed || suspended || !deck || item.resumeButton)return;
        const resume=document.createElement("button");
        resume.type="button";
        resume.textContent="Reproduzir";
        resume.onclick=()=>{
          unlock?.sync();
          if(twitch)player.play();else player.playVideo();
        };
        card.parentNode.querySelector(".live-switch").appendChild(resume);
        item.resumeButton=resume;
      };
      const clearResume=()=>{item.resumeButton?.remove();item.resumeButton=null;};
      const fallback=()=>{
        if(disposed||loaded)return;
        // Keep the official dialog mounted when video works but control is unavailable.
        item.nativeAudio=true;
        button.textContent="⚠";
        button.title="Áudio controlado pelo player. Confira se está mudo.";
        button.setAttribute("aria-label",button.title);
        if(!stage.querySelector("iframe")){
          release();
          frame.src=previewSource(channel,data,deck);
          stage.replaceChildren(frame);
          item.release=twitch?(deck?fitDeckTwitch(card,label,stage,frame):fitPlayerViewport(stage,frame,400,300)):null;
          label.textContent+=" • Áudio pelo player";
        }
      };
      let playerEventsBound=false;
      const playing=()=>{
        if(disposed)return;
        if(suspended){try{player.setMuted(true);player.pause();}catch{}return;}
        playingNow=true;
        clearResume();
        item.playbackProblem?.remove();item.playbackProblem=null;
        unlock?.sync();
      };
      const bindPlayerEvents=()=>{
        if(playerEventsBound||typeof player?.addEventListener!=="function")return;
        playerEventsBound=true;
        const events=window.Twitch?.Player;
        const on=(event,handler)=>{if(event)player.addEventListener(event,handler);};
        on(events?.PLAY,()=>unlock?.sync());
        on(events?.PLAYING,playing);
        on(events?.PAUSE,()=>{playingNow=false;});
        on(events?.ENDED,()=>{playingNow=false;});
        on(events?.PLAYBACK_BLOCKED,blocked);
      };
      const ready=()=>{
        if(disposed||loaded)return;
        if(twitch&&typeof instance?.getPlayer==="function"){
          const actual=instance.getPlayer();
          if(!actual)return;
          player=actual;
        }
        if(twitch)bindPlayerEvents();
        loaded=true;
        clearTimeout(deadline);
        item.playbackProblem?.remove();item.playbackProblem=null;
        item.nativeAudio=false;
        unlock?.();
        if(deck)unlock=previewLock(player,twitch,button);
        if(twitch){
          // A hidden Deck must not keep sounding/decoding, but removing its
          // iframe loses the Twitch-owned viewer login and content consent.
          // Only preserve official SDK players that can be safely paused.
          item.suspend=()=>{
            if(disposed||!loaded||typeof player?.pause!=="function"||typeof player?.setMuted!=="function")return false;
            if(suspended)return true;
            try{
              wasPlaying=playingNow;
              player.setMuted(true);player.pause();
              unlock?.();unlock=null;suspended=true;playingNow=false;
              return true;
            }catch{return false;}
          };
          item.resume=()=>{
            if(disposed||!suspended)return;
            suspended=false;if(deck)unlock=previewLock(player,true,button);
            // Reopening the Deck resumes only an already-playing preview;
            // leave any provider sign-in or consent dialog untouched.
            if(wasPlaying){try{player.play();}catch{blocked();}}
            wasPlaying=false;
          };
          if(deck?state.deckVisible===false:!modPreviewVisible())item.suspend();
        }
      };
      const release=()=>{
        disposed=true;
        clearTimeout(deadline);
        unlock?.();
        button.remove();
        clearResume();
        unfit?.();
        item.suspend=null;item.resume=null;
        try{(instance||player)?.destroy?.();}catch{}
      };
      try{
        if(twitch){
          const slot=document.createElement("div");
          slot.id="deck-player-"+(++playerSerial);
          slot.style.cssText=frame.style.cssText;
          stage.replaceChildren(slot);
          const fullEmbed=Player===window.Twitch?.Embed;
          instance=player=new Player(slot.id,{channel:data.login||channel.login,parent:[location.hostname],width:"100%",height:"100%",autoplay:deck,muted:true,...(fullEmbed?{layout:"video"}:{})});
          // The full Embed API has its own events; the extracted Player
          // exposes the playback events. Do not register Player events on Embed.
          if(fullEmbed){
            instance.addEventListener(Player.VIDEO_READY,ready);
            instance.addEventListener(Player.VIDEO_PLAY,playing);
          }else{
            const events=window.Twitch?.Player||Player;
            if(events.READY)instance.addEventListener(events.READY,ready);
            bindPlayerEvents();
          }
          if(deck){unfit=fitDeckTwitch(card,label,stage,slot);label.after(button);}
          else unfit=fitPlayerViewport(stage,slot,400,300);
        }else{
          frame.src+="&enablejsapi=1&origin="+encodeURIComponent(location.origin);
          stage.replaceChildren(frame);
          unfit=fitPlayerViewport(stage,frame,200,200);
          player=new Player(frame,{events:{onReady:ready,onAutoplayBlocked:blocked,onStateChange:event=>{
            if(disposed)return;
            if(event.data===1){clearResume();item.playbackProblem?.remove();item.playbackProblem=null;}
            unlock?.sync();
          },onError:event=>{
            if(!disposed)showPlaybackProblem(item,channel,data,youtubePlaybackError(Number(event.data)),true);
          }}});
          if(deck)card.parentNode.querySelector(".live-switch").appendChild(button);
        }
        if(!loaded)deadline=setTimeout(fallback,10000);
        return release;
      }catch{release();return null;}
    }

    function deckPreviewImageURL(platform, data) {
      if (platform === "youtube" && data.privacy === "private") return null;
      if (typeof data.imageUrl !== "string" || data.imageUrl.length > 2048) return null;
      try {
        const url = new URL(data.imageUrl);
        const allowed = platform === "twitch" ? ["static-cdn.jtvnw.net"] :
          platform === "youtube" ? ["i.ytimg.com","img.youtube.com"] : [];
        if(platform==="kick" && (url.hostname==="kick.com"||url.hostname.endsWith(".kick.com")))allowed.push(url.hostname);
        if (url.protocol !== "https:" || !allowed.includes(url.hostname) || url.username ||
            url.password || url.port || url.hash) return null;
        if (platform === "twitch") url.searchParams.set("bls_frame",String(Math.floor(Date.now()/30000)));
        return url.href;
      } catch { return null; }
    }

    function showDeckImage(item, channel, data) {
      const url=deckPreviewImageURL(channel.platform,data);
      if (item.displayingImage && item.imageSource===url) return;
      item.release?.();item.release=null;item.source=null;item.playbackProblem=null;item.nativeAudio=false;
      item.displayingImage=true;item.imageSource=url;
      const {stage}=item;
      const caption=document.createElement("span");
      caption.style.cssText="position:relative;align-self:flex-start;margin:auto 6px 6px;padding:3px 6px;background:#050b0de8;color:#fff;border-radius:5px;pointer-events:none";
      caption.textContent=channel.platform==="kick"?(url?"Live na Kick · miniatura":"Live na Kick · toque em Abrir player"):url?(channel.platform==="twitch"?"Miniatura da live":"Capa da live no YouTube"):
        (data.privacy==="private"?"Live privada · sem imagem no Deck":"Ao vivo · sem imagem da plataforma");
      if (!url) { stage.replaceChildren(caption);return; }
      const img=document.createElement("img");
      img.alt="Imagem fornecida pelo canal ao vivo";
      img.decoding="async";img.referrerPolicy="no-referrer";
      img.style.cssText="position:absolute;inset:0;width:100%;height:100%;object-fit:contain;pointer-events:none";
      img.onerror=()=>{
        if (img.parentNode!==stage) return;
        img.remove();caption.textContent="Ao vivo · imagem indisponível";
      };
      stage.replaceChildren(img,caption);
      img.src=url;
    }

    async function updatePreview(host, channels, deck, choices=channels) {
      if (!host) return;
      const key = JSON.stringify([channels.map(c => [c.id, c.platform, c.provider_id]),deck?choices.map(c=>c.id):null]);
      let view = previews.get(host);
      if (!view || view.key !== key || !host.contains(view.first)) {
        view?.cards.forEach(item=>item.release?.());
        host.replaceChildren();
        if (deck && choices.length) {
          const heading = document.createElement("div");
          heading.className="small live-switch";
          heading.setAttribute?.("role","group");
          heading.setAttribute?.("aria-label","Prévia do Deck");
          if(choices.length<2 && choices[0].platform!=="recording")heading.textContent="PRÉVIA DO SEU CANAL";
          else fillDeckPicker(heading,choices,channels[0]?.id,channel=>{
            if (channel.platform==="recording") {
              selectDeckRecording(true);
              void renderDeckPreview();
              return;
            }
            selectDeckRecording(false);
            const options={...state.deckOptions,preview:String(channel.id)};
            try{saveDeck(options,deckKey());}
            catch{
              state.deckOptions=options;
              void renderDeckPreview();
            }
            const picker=document.getElementById("deckPreviewChannel");
            if(picker)picker.value=options.preview;
          });
          host.appendChild(heading);
        }
        if (!channels.length) {
          const emptyText = deck
            ? "Conecte sua própria conta Twitch, YouTube ou Kick para exibir a prévia do seu canal."
            : "Nenhum canal selecionado.";
          if (deck && host.firstChild) host.appendChild(document.createTextNode(emptyText));
          else host.textContent = emptyText;
          if (host.firstChild) previews.set(host, { key, cards:[], first:host.firstChild, version:0 });
          if (!deck) setLiveStatus("Selecione um canal ou pacote.");
          return;
        }
        const cards = channels.map(channel => {
          const card = document.createElement("div");
          card.style.cssText = "min-width:0;display:flex;flex-direction:column;gap:5px";
          if (deck) {
            card.style.cssText+=";margin-top:0;min-height:0;flex:1 1 0";
            card.className="deck-preview-card";
          }
          else card.className="single-live";
          const label = document.createElement("strong");
          label.className = "small";
          const stage = document.createElement("div");
          stage.style.cssText = "position:relative;width:100%;aspect-ratio:16/9;background:#050b0d;border-radius:10px;overflow:hidden;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:8px;color:#91a2aa;font-size:12px;text-align:center;isolation:isolate";
          if(deck)stage.style.cssText+=";flex:1 1 0;min-height:0";
          else stage.className="single-live-stage";
          stage.textContent = "Verificando transmissão…";
          card.append(label, stage);
          host.appendChild(card);
          return {card,label,stage,platform:channel.platform};
        });
        view = {key, cards, first:host.firstChild, version:0, recording:deck && channels[0]?.platform==="recording"};
        previews.set(host, view);
      }
      if (!channels.length) return;
      if (deck && channels[0].platform === "recording") {
        renderDeckRecordingCard(view.cards[0]);
        return;
      }
      const version = ++view.version;
      const current = () => previews.get(host) === view && version === view.version;
      const results = await Promise.all(channels.map(async (channel, index) => {
        const item=view.cards[index];
        const {card,stage,label}=item;
        const name = platformName(channel.platform).toUpperCase() + " • " +
          (channel.custom_name || channel.display_name || channel.login);
        if (!label.textContent) label.textContent = name;
        try {
          const data = await verifyLive(channel);
          if (!current()) return;
          if (data.status === "offline") {
            item.watch=null;item.imageOnly=!deck;item.displayingImage=false;item.playControl?.remove();item.playControl=null;item.viewerAction?.remove();item.viewerAction=null;
            item.release?.();item.release=null;item.source=null;item.playbackProblem=null;
            label.textContent = name + " • OFFLINE";
            stage.textContent = "OFFLINE • ausência confirmada pela API.";
            return "offline";
          }
          const restricted=channel.platform==="youtube" && (data.embeddable===false || data.privacy==="private");
          if(channel.platform==="twitch"&&typeof window!=="undefined"&&window.Capacitor?.isNativePlatform?.())
            nativeTwitchViewerAction(item,channel,data,deck?(view.first.querySelector(".deck-preview-options")||view.first):panel.querySelector("#modLiveSwitch"));
          if(deck || channel.platform==="kick"){
            const watch=restricted?"":watchSource(channel,data);
            if(item.watch!==watch){
              item.watch=watch;
              item.imageOnly=!deck;
            }
            if(watch && !item.playControl){
              const button=document.createElement("button");
              button.type="button";button.className="deck-twitch-size";
              item.playControl=button;
              if(deck){
                const heading=view.first;
                (heading.querySelector(".deck-preview-options")||heading).appendChild(button);
              }else card.appendChild(button);
            } else if(!watch && item.playControl){
              item.playControl.remove();item.playControl=null;
            }
            if(item.playControl){
              item.playControl.textContent=item.imageOnly?"Abrir player":deck?"Ver miniatura":"Fechar player";
              item.playControl.onclick=()=>{
                const picker=item.playControl.closest?.("details");
                if(picker)picker.open=false;
                item.imageOnly=!item.imageOnly;
                void (deck?renderDeckPreview():refreshLive());
              };
            }
            if(!watch || item.imageOnly){
              label.textContent=name+" • AO VIVO";
              showDeckImage(item,channel,data);
              return "live";
            }
          }
          item.displayingImage=false;
          const src = previewSource(channel, data, deck);
          if(restricted){
            item.release?.();item.release=null;item.source=null;item.nativeAudio=false;
            label.textContent=name+" • AO VIVO";
            const message=data.embeddable===false?"O YouTube não permite incorporar esta live."
              :"Live privada: abra no YouTube com a conta autorizada.";
            showPlaybackProblem(item,channel,data,message);
            return "live";
          }
          if (item.source !== src || !stage.firstChild) {
            // Both Twitch previews use the documented viewer-auth-capable embed
            // in video-only mode, with the same Studio origin. The provider owns
            // its separate viewer login/cookies. Never append tokens to embeds.
            const Player=channel.platform!=="kick"?await deckPlayerAPI(channel.platform):null;
            if(!current())return;
            const frame = document.createElement("iframe");
            frame.src = src;
            frame.title = "Prévia da transmissão " + name;
            frame.allow = "autoplay; fullscreen; picture-in-picture";
            frame.allowFullscreen = true;
            frame.referrerPolicy = "strict-origin-when-cross-origin";
            frame.style.cssText = "position:absolute;inset:0;display:block;width:100%;height:100%;min-width:100%;min-height:100%;max-width:none;max-height:none;border:0;margin:0;padding:0";
            item.release?.();item.playbackProblem=null;
            // Maintain a valid provider viewport in compact layouts; CSS scales the player without cropping controls.
            item.release=Player?mountDeckPlayer(Player,channel,data,item,frame,deck):null;
            item.nativeAudio=deck&&!item.release&&channel.platform!=="kick";
            if(!item.release){
              if(frame.src!==src)frame.src=src;
              stage.replaceChildren(frame);
              const twitch=channel.platform==="twitch";
              if(twitch&&deck&&typeof ResizeObserver==="function")item.release=fitDeckTwitch(card,label,stage,frame);
              else if(channel.platform!=="kick")item.release=fitPlayerViewport(stage,frame,twitch?400:200,twitch?300:200);
              else item.release=()=>{frame.remove();};
            }
            item.source=src;
          }
          if(item.resume&&(deck?state.deckVisible!==false:modPreviewVisible()))item.resume();
          label.textContent = name + " • AO VIVO" + (item.nativeAudio?" • Áudio pelo player":"");
          return "live";
        } catch (error) {
          if (!current()) return;
          label.textContent = name + " • ERRO DE VERIFICAÇÃO";
          if (!stage.querySelector("iframe") && !item.displayingImage)
            showVerificationError(stage, channel, error.message, deck ? renderDeckPreview : refreshLive);
          return "error";
        }
      }));
      if (current() && !deck) {
        const count = status => results.filter(value => value === status).length;
        setLiveStatus(count("live")+" AO VIVO • "+count("offline")+" OFFLINE • "+count("error")+" ERRO(S) DE VERIFICAÇÃO.");
      }
    }
    function fillDeckPicker(host,choices,current,choose){
      const picker=document.createElement("details");
      picker.className="deck-preview-picker";
      const summary=document.createElement("summary");
      summary.textContent="Prévia: "+platformName(choices.find(c=>c.id===current)?.platform||choices[0]?.platform);
      summary.setAttribute("aria-label","Selecionar prévia");
      const options=document.createElement("div");
      options.className="deck-preview-options";
      fillSwitch(options,choices,current,choose,()=>{picker.open=false;});
      picker.addEventListener("keydown",event=>{if(event.key==="Escape"){picker.open=false;summary.focus();}});
      picker.addEventListener("focusout",event=>{if(event.relatedTarget&&!picker.contains(event.relatedTarget))picker.open=false;});
      picker.append(summary,options);host.appendChild(picker);
    }
    function fillSwitch(host,choices,current,choose,close){
      host.replaceChildren();
      for(const item of choices){
        const button=document.createElement("button");
        button.type="button";
        const platform=platformName(item.platform);
        const name=item.display_name||item.login||item.custom_name||"";
        button.textContent=choices.filter(c=>c.platform===item.platform).length>1?platform+" · "+name:platform;
        button.title=name?platform+" · "+name:platform;
        button.dataset.platform=item.platform;
        button.setAttribute("aria-pressed",String(item.id===current));
        button.addEventListener("click",()=>{close?.();if(item.id!==current)choose(item);});
        host.appendChild(button);
      }
    }
    function refreshLive() {
      const group=selectedPreviewChannels();
      const active=group.find(c=>c.id===state.selectedPreview)||group[0];
      const choices=group.slice();
      for(const platform of ["twitch","youtube","kick"]){
        if(choices.some(c=>c.platform===platform))continue;
        const own=ownedChannels().find(c=>c.platform===platform);
        if(own)choices.push(own);
      }
      fillSwitch(panel.querySelector("#modLiveSwitch"),choices,active?.id,item=>{
        if(!group.some(c=>c.id===item.id)){
          void selectPreviewChannel(item.id,item.id);
          return;
        }
        state.selectedPreview=item.id;
        void refreshLive();
      });
      return updatePreview(player,active?[active]:[],false);
    }
    function modPreviewVisible(){return !page.classList.contains("hidden")&&!liveView.hidden;}
    function syncModPlayback(){
      const visible=modPreviewVisible();
      if(state.modPreviewVisible===visible)return;
      state.modPreviewVisible=visible;
      const view=previews.get(player),item=view?.cards[0];
      if(visible){if(state.selectedPreviewIds.length)void refreshLive();return;}
      if(item?.platform!=="twitch")return;
      if(!item.suspend?.()){
        // No API means no way to guarantee a user-unmuted fallback stops.
        // Rebuild only that fallback on return, never a working SDK frame.
        disposeModPreview();
      }
    }
    function setDeckVisible(visible) {
      if(state.deckVisible===visible)return;
      state.deckVisible=visible;
      if(visible){void renderDeckPreview();return;}
      // Invalidate pending status/SDK responses and safely pause an existing
      // interactive Twitch player. Do not destroy its consent/login just for
      // navigating between Deck and MOD CENTER. Other players keep the previous
      // disposal path; never retain a fallback iframe that cannot be muted/paused.
      const host=state.deckPreviewHost;
      const view=previews.get(host);
      if(!view || view.recording)return;
      view.version++;
      if(view.cards.length===1&&view.cards[0].suspend?.())return;
      disposeDeckPreview();
    }
    function renderDeckPreview() {
      if(!state.deckVisible && !state.deckRecordingSelected)return;
      const channels=ownedChannels();
      const choices=state.deckRecordingChoice?[...channels,state.deckRecordingChoice]:channels;
      const selected=state.deckRecordingSelected&&state.deckRecordingChoice?[state.deckRecordingChoice]
        :channels.filter(c=>String(c.id)===state.deckOptions?.preview);
      return updatePreview(state.deckPreviewHost,selected.slice(0,1),true,choices);
    }
    function parseTwitch(line) {
      const match = line.match(/^@([^ ]+) :([^! ]+)(?:![^ ]+)? PRIVMSG #([a-z0-9_]+) :(.*)$/i);
      if (!match) return null;
      const tags = {};
      for (const pair of match[1].split(";")) {
        const i=pair.indexOf("=");
        if(i>0) tags[pair.slice(0,i)]=pair.slice(i+1).replace(/\\s/g," ").replace(/\\:/g,";").replace(/\\r/g,"\r").replace(/\\n/g,"\n");
      }
      if (!tags.id || !tags["tmi-sent-ts"]) return null;
      const stamp = Number(tags["tmi-sent-ts"]);
      if (!Number.isFinite(stamp)) return null;
      const badges=String(tags.badges||"").split(",").filter(Boolean).map(value=>{const parts=value.split("/");return {name:parts[0],version:parts[1]||""};});const badgeInfo=String(tags["badge-info"]||"").split(",").find(value=>value.startsWith("subscriber/"));const addBadge=(name,version="")=>{if(!badges.some(badge=>badge.name===name))badges.push({name,version});};if(tags.subscriber==="1")addBadge("subscriber",badgeInfo?.split("/")[1]||"");if(tags.mod==="1")addBadge("moderator");if(tags.vip==="1")addBadge("vip");if(tags["user-type"]==="admin")addBadge("admin");const bits=Math.max(0,Number(tags.bits)||0);if(bits)addBadge("bits",String(bits));return { channelLogin:match[3].toLowerCase(), id:tags.id, userId:tags["user-id"] || "", author:tags["display-name"] || tags.login || match[2], content:match[4], emotes:tags.emotes||"", time:new Date(stamp).toISOString(), kind:"chat",badges,bits };
    }
    function flushTwitchQueue() {
      if (!state.queue.length) return;
      const batches = new Map();
      for (const entry of state.queue.splice(0)) {
        if(state.chatLives.get(entry.channelId)?.id!==entry.streamId)continue;
        if (!batches.has(entry.channelId)) batches.set(entry.channelId,{streamId:entry.streamId,messages:[]});
        batches.get(entry.channelId).messages.push(entry.message);
      }
      for (const [channelId, {streamId,messages}] of batches) {
        const chunks = [];
        for (let i=0;i<messages.length;i+=100) chunks.push(messages.slice(i,i+100));
        for (const batch of chunks) {
          void api("/api/mod-center/chat/ingest",{method:"POST",body:JSON.stringify({channelId,streamId,messages:batch})})
            .then(data=>{if(state.chatLives.get(channelId)?.id!==streamId)return;if(data.accepted===false)void refreshChatLive();})
            .catch(()=>{if(state.chatLives.get(channelId)?.id===streamId)setChatStatus("Chat ativo neste aparelho; sincronização temporária indisponível.");});
        }
      }
    }
    function connectTwitch(channels) {
      if (!channels.length||state.stopped||state.paused||state.socket?.readyState<=1) return;
      cancelTwitchRetry();
      const byLogin = new Map(channels.map(channel => [String(channel.login || "").toLowerCase(), channel]));
      const socket = new WebSocket("wss://irc-ws.chat.twitch.tv:443"); state.socket = socket;
      const current=()=>state.socket===socket&&socket.readyState===WebSocket.OPEN;
      socket.onopen = () => {
        if(!current())return;
        socket.send("CAP REQ :twitch.tv/tags twitch.tv/commands");
        socket.send("NICK justinfan"+(100000+Math.floor(Math.random()*899999)));
        for (const channel of channels) if(channel.login) socket.send("JOIN #"+String(channel.login).toLowerCase());
        setChatStatus("Chat da Twitch conectado.");
      };
      socket.onmessage = event => {
        if(!current())return;
        for (const line of String(event.data).split("\r\n")) {
          if (/^(?::[^ ]+ )?RECONNECT(?: |$)/.test(line)) {socket.close();return;}
          if (line.startsWith("PING")) { socket.send(line.replace("PING","PONG")); continue; }
          state.retryAttempt=0;
          const parsed = parseTwitch(line); if (!parsed) continue;
          const channel = byLogin.get(parsed.channelLogin); if (!channel||!messageInLive(channel,parsed.time)) continue;
          const message = {id:parsed.id,userId:parsed.userId,emotes:parsed.emotes,author:parsed.author,content:parsed.content,time:parsed.time,kind:parsed.kind,badges:parsed.badges,bits:parsed.bits};
          state.queue.push({channelId:channel.id,streamId:state.chatLives.get(channel.id).id,message});
          addMessages([{provider_message_id:message.id,author_platform_id:message.userId,emotes:message.emotes,author_name:message.author,content:message.content,received_at:message.time,platform:"twitch",studio_channel_id:channel.id,badges:message.badges,bits:message.bits}]);
        }
      };
      socket.onerror = () => { if (state.socket===socket) setChatStatus("Falha na conexão Twitch; mensagens desta live em memória."); };
      socket.onclose = () => {
        if(state.socket!==socket)return;
        state.socket=null;
        if(state.paused||state.stopped)return;
        const attempt=state.retryAttempt||0;
        state.retryAttempt=Math.min(5,attempt+1);
        const delay=Math.min(30000,1000*2**attempt);
        setChatStatus("Twitch desconectada. Nova tentativa em "+delay/1000+" s.");
        const timer=setTimeout(()=>{
          if(state.retryTimer!==timer||state.stopped||state.paused)return;
          state.retryTimer=null;
          connectTwitch(state.channels.filter(channel=>channel.platform==="twitch"));
        },delay);
        state.retryTimer=timer;
      };
      if(!state.persistTimer)state.persistTimer=setInterval(flushTwitchQueue,3000);
    }
    function cancelTwitchRetry(){
      if(state.retryTimer!=null)clearTimeout(state.retryTimer);
      state.retryTimer=null;
    }
    function stopChatStreams(){
      cancelTwitchRetry();
      state.retryAttempt=0;
      const socket=state.socket;
      state.socket=null;
      try{socket?.close();}catch{}
      if(state.persistTimer){clearInterval(state.persistTimer);state.persistTimer=0;}
      for(const stream of state.kickStreams.values())try{stream.source.close();}catch{}
      state.kickStreams.clear();
      state.pollEpoch=(state.pollEpoch||0)+1;
      for(const timer of state.pollTimers.values())clearTimeout(timer);
      state.pollTimers.clear();
      flushTwitchQueue();
    }
    function updateKickHealth(channel,phase,lastDelivery){
      const old=state.kickHealth.get(channel.id)||{};
      const value={phase,lastDelivery:lastDelivery??old.lastDelivery??null};state.kickHealth.set(channel.id,value);
      for(const mount of state.mounts){const label=mount.querySelector("[data-kick-chat-health]");if(!label)continue;
        const available=state.channels.some(c=>c.platform==="kick"&&!c.previewOnly);
        label.hidden=!available;
        label.textContent="KICK • "+(state.paused?"PAUSADO":phase==="auth"?"REAUTORIZE EM CONEXÕES":phase==="retry"?"RECONECTANDO":phase==="poll"?"CONSULTA ATIVA":phase==="live"?"TEMPO REAL":"CONECTANDO")+(value.lastDelivery?" · mensagem recebida":" · aguardando mensagem");
        label.dataset.kickPhase=phase;
      }
    }
    function applyKickSnapshot(channel,data,phase){
      if(typeof data?.live==="boolean")applyChatSession(channel,data);
      if(!Array.isArray(data?.messages)){console.warn("[BobLostKick] snapshot_parse_error");return;}
      const valid=data.messages.filter(m=>m&&m.platform==="kick"&&typeof m.provider_message_id==="string"&&typeof m.content==="string"&&messageInLive(channel,m.received_at));
      state.messages=state.messages.filter(m=>m.studio_channel_id!==channel.id);
      addMessages(valid.map(m=>({...m,studio_channel_id:channel.id})));
      updateKickHealth(channel,phase,data.lastDelivery||valid.at(-1)?.received_at);
    }
    function closeKick(channel){
      const stream=state.kickStreams.get(channel.id);if(stream){try{stream.source.close();}catch{}state.kickStreams.delete(channel.id);}
    }
    function openKick(channel,active){
      if(typeof EventSource!=="function"||state.kickStreams.has(channel.id))return;
      const source=new EventSource("/api/kick/chat/stream?"+new URLSearchParams({channelId:channel.id}));
      const stream={source,ready:false,lastSeen:0};
      state.kickStreams.set(channel.id,stream);
      const current=()=>active()&&state.kickStreams.get(channel.id)===stream;
      source.onopen=()=>{if(current()){stream.lastSeen=Date.now();updateKickHealth(channel,"live");console.info("[BobLostKick] stream_open");}};
      source.addEventListener("messages",event=>{
        if(!current())return;
        try{const data=JSON.parse(event.data);if(!Array.isArray(data.messages))throw Error("snapshot");stream.ready=true;stream.lastSeen=Date.now();applyKickSnapshot(channel,data,"live");}
        catch{console.warn("[BobLostKick] stream_parse_error");stream.ready=false;}
      });
      source.onerror=()=>{if(current()){stream.ready=false;updateKickHealth(channel,"retry");console.info("[BobLostKick] stream_reconnecting");}};
    }
    async function pollKick(channel) {
      const revision=channelRevision,epoch=state.pollEpoch;
      const active=()=>revision===channelRevision&&epoch===state.pollEpoch&&!state.stopped&&!state.paused&&state.channels.some(item=>item.id===channel.id);
      if(!active())return;
      let delay=5000;
      try{
        const visible=document.visibilityState!=="hidden"&&(state.deckChannelIds.includes(channel.id)||selectedChatChannels().some(c=>c.id===channel.id));
        if(!visible||!state.chatLives.has(channel.id)){closeKick(channel);}
        else {
          let stream=state.kickStreams.get(channel.id);
          if(stream?.source.readyState===2){closeKick(channel);stream=null;delay=15000;}
          if(!stream&&delay===5000){openKick(channel,active);stream=state.kickStreams.get(channel.id);}
          if(!stream?.ready){
            const data=await api("/api/mod-center/chat/messages?"+new URLSearchParams({channelId:channel.id,limit:"80"}));
            if(active()&&!state.kickStreams.get(channel.id)?.ready){applyChatSession(channel,data);applyKickSnapshot(channel,data,"poll");}
          }
        }
      }catch(error){delay=error?.status===429?30000:12000;if(active())updateKickHealth(channel,error?.status===401||error?.status===403?"auth":"retry");}
      if(active())state.pollTimers.set(channel.id,setTimeout(()=>{if(active())void pollKick(channel);},delay));
    }
    async function pollYouTube(channel) {
      const revision=channelRevision,epoch=state.pollEpoch;
      const active=()=>revision===channelRevision&&epoch===state.pollEpoch&&!state.stopped&&!state.paused&&state.channels.some(item=>item.id===channel.id);
      if(!active())return;
      if(!chatChannels().some(c=>c.id===channel.id)){state.pollTimers.set(channel.id,setTimeout(()=>{if(active())void pollYouTube(channel);},15000));return;}
      try {
        const query = new URLSearchParams({channelId:channel.id});
        const cursor=state.pageTokens.get(channel.id);
        if(cursor){
          query.set("pageToken",cursor.token);
          if(cursor.videoId)query.set("videoId",cursor.videoId);
        }
        const data = await api("/api/mod-center/chat/poll?"+query.toString());
        if(!active())return;
        const live=applyChatSession(channel,data);
        if(data.nextPageToken&&live)state.pageTokens.set(channel.id,{token:data.nextPageToken,videoId:data.videoId});else state.pageTokens.delete(channel.id);
        if(data.live===false){setChatStatus("YouTube sem transmissão ao vivo ou sem chat ativo neste canal. O Studio continuará verificando automaticamente.");}
        if (live&&data.messages && data.messages.length) {
          addMessages(data.messages.filter(message=>messageInLive(channel,message.time)).map(message=>({provider_message_id:message.id,author_name:message.author,content:message.content,author_platform_id:message.userId,received_at:message.time,platform:"youtube",studio_channel_id:channel.id,kind:message.kind,badges:message.badges||[]})));
        }
        if(state.paused)return;
        const delay=Math.max(3000,data.pollingIntervalMillis||5000);
        state.pollTimers.set(channel.id,setTimeout(()=>{if(active())void pollYouTube(channel);},delay));
      } catch (error) {
        if(!active())return;
        setChatStatus("Falha no chat YouTube: "+error.message);
        state.pollTimers.set(channel.id,setTimeout(()=>{if(active())void pollYouTube(channel);},10000));
      }
    }
    function stopRealtime({preserveModPreview=false} = {}) {
      channelRevision++;
      // Returning from the Twitch iframe triggers focus and a channel refresh.
      // Keep consent on the same player until updatePreview checks the channel and URL.
      const deck=previews.get(state.deckPreviewHost);
      // A manual refresh of the same authorized room must not recreate the
      // MOD CENTER iframe and lose provider-owned consent/playback state.
      // OAuth/account changes, disconnect and unload use the default (dispose).
      const mod=preserveModPreview?previews.get(player):null;
      for(const [host,view] of previews)if(host!==state.deckPreviewHost&&view!==mod)view.cards.forEach(item=>item.release?.());
      previews.clear(); pendingLive.clear();
      if(mod){mod.version++;previews.set(player,mod);}
      if(deck?.recording || deck?.cards.some(item=>item.release)){
        deck.version++;
        previews.set(state.deckPreviewHost,deck);
      }
      state.stopped = true;
      state.queue=[];state.chatLives.clear();state.chatChecks.clear();state.messages=[];renderMessages();
      stopChatStreams();
      state.pageTokens.clear();
      if(state.liveTimer){clearInterval(state.liveTimer);state.liveTimer=0;}
    }
    function setPaused(paused) {
      if(state.paused===Boolean(paused))return;
      state.paused=Boolean(paused);
      if(state.paused){
        stopChatStreams();
        setChatStatus("Recebimento pausado • mensagens desta live em memória.");for(const c of state.channels.filter(c=>c.platform==="kick"&&!c.previewOnly))updateKickHealth(c,"retry");
      }else if(!state.stopped){
        void refreshChatLive();
        connectTwitch(state.channels.filter(channel=>channel.platform==="twitch"));
        for(const channel of state.channels.filter(channel=>channel.platform==="youtube"))void pollYouTube(channel);
        for(const channel of state.channels.filter(channel=>channel.platform==="kick"&&!channel.previewOnly))void pollKick(channel);
        setChatStatus("Recebimento retomado • chat unificado ativo.");
      }
      for(const mount of state.mounts){const control=mount.querySelector("[data-mod-chat-pause]");if(control){control.textContent=state.paused?"▶ Retomar":"Ⅱ Pausar";control.setAttribute("aria-pressed",String(state.paused));}}
    }
    async function removeMessage(message) {
      if (!message.studio_channel_id || !message.provider_message_id || !confirm("Excluir esta mensagem na plataforma?")) return;
      try {
        await api("/api/mod-center/chat/delete",{method:"POST",body:JSON.stringify({channelId:message.studio_channel_id,messageId:message.provider_message_id})});
        state.messages=state.messages.filter(item=>!(item.studio_channel_id===message.studio_channel_id&&item.provider_message_id===message.provider_message_id));
        renderMessages();
      } catch(error) { setChatStatus(error.message); }
    }
    async function moderateMessage(message,action) {
      if(!message.studio_channel_id||!message.author_platform_id)return;
      if(!confirm((action==="timeout"?"Aplicar timeout de 10 minutos":"Banir")+" "+(message.author_name||"este usuário")+" neste canal?"))return;
      try{
        await api("/api/mod-center/moderation/action",{method:"POST",body:JSON.stringify({channelId:message.studio_channel_id,targetUserId:message.author_platform_id,action,duration:600,reason:"Moderação pelo Bob Lost Studio"})});
        setChatStatus((action==="timeout"?"Timeout aplicado em ":"Ban aplicado em ")+(message.author_name||"usuário")+".");
      }catch(error){setChatStatus("Falha na moderação: "+error.message);}
    }
    function channelsForSend(mount,target){const base=mount.dataset.scope==="deck"?ownedChannels():mount.dataset.scope==="modcenter"?selectedChatChannels():state.channels;return target.value==="all"?base.filter(channel=>["twitch","youtube","kick"].includes(channel.platform)&&(channel.platform!=="kick"||channel.chatWrite===true)):target.value==="both"?base.filter(channel=>["twitch","youtube"].includes(channel.platform)):base.filter(channel=>channel.platform===target.value);}
    function syncChatTargets(){
      for(const mount of state.mounts){
        const scope=mount.dataset.scope||"modcenter";
        const filter=mount.querySelector("[data-mod-chat-channel]");
        if(filter&&scope==="modcenter"){
          const previous=filter.value,base=selectedChatChannels();filter.replaceChildren();
          const all=document.createElement("option");all.value="all";all.textContent="Todos os canais do chat";filter.appendChild(all);
          for(const group of channelPackages(base)){const groupNode=document.createElement("optgroup");groupNode.label=group.name;for(const channel of group.channels){const option=document.createElement("option");option.value=channel.id;option.textContent=platformName(channel.platform)+" · "+(channel.display_name||channel.login);groupNode.appendChild(option);}filter.appendChild(groupNode);}
          filter.value=base.some(channel=>channel.id===previous)?previous:"all";
        }
        const target=mount.querySelector("[data-mod-chat-target]");if(!target)continue;
        const base=scope==="deck"?ownedChannels():scope==="modcenter"?selectedChatChannels():state.channels;
        const hasTwitch=base.some(channel=>channel.platform==="twitch"),hasYouTube=base.some(channel=>channel.platform==="youtube"),kick=base.find(channel=>channel.platform==="kick"),previous=target.value;
        target.replaceChildren();
        const choices=[];
        if(hasTwitch)choices.push(["twitch","Twitch"]);
        if(hasYouTube)choices.push(["youtube","YouTube"]);
        if(kick)choices.push(["kick",kick.chatWrite?"Kick":"Kick (autorize o envio)"]);
        if(hasTwitch&&hasYouTube)choices.push(["both","Twitch + YouTube"]);
        const enabled=choices.filter(([v])=>["twitch","youtube","kick"].includes(v)&&(v!=="kick"||kick?.chatWrite));
        if(kick?.chatWrite&&enabled.length>1)choices.push(["all",enabled.map(([,label])=>label).join(" + ")]);
        for(const [value,label] of choices){const option=document.createElement("option");option.value=value;option.textContent=label;target.appendChild(option);}
        target.value=choices.some(([v])=>v===previous)?previous:hasTwitch&&hasYouTube?"both":enabled[0]?.[0]??choices[0]?.[0]??"";
        const input=mount.querySelector("[data-mod-chat-input]");if(input)input.maxLength=channelsForSend(mount,target).some(c=>c.platform==="youtube")?200:500;
      }
    }
    async function sendMessage(event) {
      event.preventDefault();
      const mount=event.currentTarget.closest(".studio-mod-chat");
      const input=mount.querySelector("[data-mod-chat-input]");
      const target=mount.querySelector("[data-mod-chat-target]");
      const button=mount.querySelector("[data-mod-chat-send]");
      if(button.disabled)return;
      const draft=input.value,message=draft.trim();if(!message)return;
      const channels=channelsForSend(mount,target);
      if(!channels.length){setChatStatus("Não há canais conectados para este destino.");return;}
      if(channels.some(channel=>channel.platform==="kick"&&channel.chatWrite!==true)){setChatStatus("Autorize Kick novamente em Conexões para liberar o envio de mensagens.");return;}
      if(channels.some(channel=>channel.platform==="youtube")&&message.length>200){setChatStatus("Para enviar também ao YouTube, use até 200 caracteres.");return;}
      button.disabled=true;
      try {
        const results=await Promise.allSettled(channels.map(channel=>api("/api/mod-center/chat/send",{method:"POST",body:JSON.stringify({channelId:channel.id,message})})));
        const sent=results.filter(result=>result.status==="fulfilled").length;
        const failed=results.length-sent;
        if(sent){if(input.value===draft)input.value="";setChatStatus(failed?"Envio confirmado em "+sent+" canal(is). "+failed+(failed===1?" falhou.":" falharam."):"Mensagem enviada para "+sent+" canal(is).");}
        else setChatStatus("Falha ao enviar: "+results.map(result=>result.status==="rejected"?result.reason.message:"").filter(Boolean).join(" • "));
      } finally { button.disabled=false; }
    }
    async function selectPreviewChannel(packageKey,preferred) {
      const group=channelPackages(state.channels).find(item=>item.key===packageKey)||channelPackages(state.channels).find(item=>item.channels.some(channel=>channel.id===packageKey));
      state.selectedPreviewIds=group?group.channels.map(channel=>channel.id):[];
      state.selectedPreview=preferred||group?.channels.find(c=>c.platform==="twitch")?.id||state.selectedPreviewIds[0]||"";
      channelSelect.value=group?.key||"";
      pruneInactiveChat();
      renderMessages();
      syncChatTargets();
      await loadHistory();
      await Promise.all([refreshLive(),refreshChatLive()]);
    }
    async function loadChannels({preserveModPreview=false} = {}) {
      const priorScope=state.deckScope;
      // Only preserve a mounted provider player for a verified account scope.
      stopRealtime({preserveModPreview:preserveModPreview&&Boolean(priorScope)});
      const revision=channelRevision;
      try {
        const data=await api("/api/mod-center/channels");
        if(revision!==channelRevision)return false;
        state.channels=Array.from(new Map((data.channels||[]).filter(channel=>["twitch","youtube","kick"].includes(channel.platform)).map(channel=>[channel.platform+":"+String(channel.provider_id||channel.id),channel])).values());
        let ownedData={channels:[]};
        try{ownedData=await api("/api/mod-center/channels/owned");}catch(error){console.warn("[DECK OWN CHANNELS]");}
        if(revision!==channelRevision)return false;
        state.deckChannels=Array.from(new Map((ownedData.channels||[]).filter(channel=>["twitch","youtube","kick"].includes(channel.platform)).map(channel=>[channel.platform+":"+String(channel.provider_id||channel.id),channel])).values());
        channelSelect.replaceChildren();
        for(const group of channelPackages(state.channels)){const option=document.createElement("option");option.value=group.key;option.textContent=packageLabel(group);channelSelect.appendChild(option);}
        for(const mount of state.mounts){
          const channelFilter=mount.querySelector("[data-mod-chat-channel]");
          if(channelFilter){const previous=channelFilter.value;channelFilter.replaceChildren();const all=document.createElement("option");all.value="all";all.textContent="Todos os canais do chat";channelFilter.appendChild(all);for(const group of channelPackages(state.channels)){const groupNode=document.createElement("optgroup");groupNode.label=group.name;for(const channel of group.channels){const option=document.createElement("option");option.value=channel.id;option.textContent=platformName(channel.platform)+" · "+(channel.display_name||channel.login);groupNode.appendChild(option);}channelFilter.appendChild(groupNode);}channelFilter.value=state.channels.some(channel=>channel.id===previous)?previous:"all";}
        }
        if(!state.channels.some(c=>c.platform==="kick"&&!c.previewOnly)){for(const mount of state.mounts){const label=mount.querySelector("[data-kick-chat-health]");if(label)label.hidden=true;}}
        state.deckScope=ownedData.scope||"";
        if(priorScope!==state.deckScope||!state.deckScope){disposeModPreview();disposeDeckPreview();}
        restoreDeck(ownedData.deck);
        if(!state.channels.length){disposeModPreview();state.messages=[];state.selectedPreviewIds=[];state.selectedPreview="";renderMessages();setStatus("Nenhum canal configurado no MOD CENTER.");panel.querySelector("#modLiveSwitch").replaceChildren();player.textContent="Adicione seus canais no MOD CENTER.";await renderDeckPreview();return true;}
        state.messages=[];state.chatLives.clear();renderMessages();
        const previous=state.selectedPreviewIds.slice();
        const groups=channelPackages(state.channels),priorGroup=groups.find(group=>group.channels.some(channel=>previous.includes(channel.id))),initial=priorGroup||groups[0];
        state.selectedPreviewIds=initial.channels.map(channel=>channel.id);
        if(!state.selectedPreviewIds.includes(state.selectedPreview))state.selectedPreview=initial.channels.find(c=>c.platform==="twitch")?.id||state.selectedPreviewIds[0]||"";channelSelect.value=initial.key;syncChatTargets();
        await loadHistory();
        if(revision!==channelRevision)return false;
        await Promise.all([refreshLive(),renderDeckPreview(),refreshChatLive()]);
        if(revision!==channelRevision)return false;
        state.stopped=false;
        if(!state.paused){
          connectTwitch(state.channels.filter(channel=>channel.platform==="twitch"));
          for(const channel of state.channels.filter(channel=>channel.platform==="youtube"))void pollYouTube(channel);
        for(const channel of state.channels.filter(channel=>channel.platform==="kick"&&!channel.previewOnly))void pollKick(channel);
        }
        state.liveTimer=setInterval(()=>{if(selectedPreviewChannels().length)void refreshLive();if(state.deckPreviewHost)void renderDeckPreview();void refreshChatLive();},30000);
        setChatStatus(state.paused?"Recebimento pausado.":"Chat unificado ativo • pacote "+packageLabel(initial)+".");
        return true;
      }catch(error){if(revision!==channelRevision)return false;disposeModPreview();disposeDeckPreview();state.channels=[];state.deckChannels=[];state.messages=[];state.chatLives.clear();state.queue=[];state.selectedPreview="";state.selectedPreviewIds=[];channelSelect.replaceChildren();renderMessages();setStatus("Conexão indisponível: "+error.message);panel.querySelector("#modLiveSwitch").replaceChildren();player.textContent="Autorize Twitch, YouTube ou Kick na aba Conexões do Studio.";await renderDeckPreview();return false;}
    }
    function disposeModPreview() {
      const view=previews.get(player);
      if(view){previews.delete(player);view.cards.forEach(item=>item.release?.());}
      player.replaceChildren();
    }
    function disposeDeckPreview(){
      const host=state.deckPreviewHost,view=previews.get(host);
      if(!view)return;
      previews.delete(host);view.cards.forEach(item=>item.release?.());host.replaceChildren();
    }
    function disconnect() {
      state.channels=[];state.deckChannels=[];state.queue=[];state.chatLives.clear();stopRealtime();disposeDeckPreview();void renderDeckPreview();state.messages=[];state.selectedPreview="";state.selectedPreviewIds=[];channelSelect.replaceChildren();panel.querySelector("#modLiveSwitch").replaceChildren();player.textContent="Autorize Twitch, YouTube ou Kick na aba Conexões do Studio.";renderMessages();setStatus("MOD CENTER desconectado.");
    }
    channelSelect.addEventListener("change",()=>selectPreviewChannel(channelSelect.value));
    refreshButton.addEventListener("click",()=>{void loadChannels({preserveModPreview:true});});
    function mountChat(chatPane, options={}) {
      const readOnly=options.scope==="deck" || Boolean(options.readOnly);
      const oldControls=chatPane.querySelector(".studio-chat-toolbar");if(oldControls)oldControls.remove();
      const oldHint=chatPane.querySelector(".studio-chat-hint");if(oldHint)oldHint.remove();
      const mount=document.createElement("section");mount.className="studio-mod-chat";mount.dataset.readOnly=String(readOnly);mount.dataset.scope=options.scope==="deck"?"deck":"modcenter";mount.style.cssText="display:flex;flex-direction:column;gap:9px;min-height:0;height:100%;overflow:hidden";
      mount.innerHTML=readOnly
        ? '<div data-kick-chat-health hidden class="small" role="status" style="font-size:10px;color:#a0fa7e;flex-shrink:0"></div><div data-mod-chat-list style="flex:1;min-height:0;overflow:auto;background:rgba(0,0,0,.16);border-radius:10px;padding:6px"></div>'
        : '<div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap"><strong>CHAT UNIFICADO • MOD CENTER</strong><label class="small" style="min-width:145px;flex:1">FILTRAR CANAL<select data-mod-chat-channel style="width:100%;margin-top:4px"><option value="all">Todos os canais</option></select></label><div style="display:flex;gap:6px"><button type="button" class="secondary" data-mod-chat-pause aria-pressed="false">Ⅱ Pausar</button><button type="button" class="secondary" data-mod-chat-refresh>↻</button></div></div><div data-mod-chat-status class="small" aria-live="polite">Conectando ao MOD CENTER…</div><div data-kick-chat-health hidden class="small" role="status" style="font-size:11px;color:#a0fa7e"></div><label class="small">ENVIAR PARA<select data-mod-chat-target style="width:100%;margin-top:5px"><option value="both">Todos os canais conectados</option></select></label><div data-mod-chat-list style="flex:1;min-height:0;max-height:58vh;overflow:auto;background:rgba(0,0,0,.16);border-radius:10px;padding:6px"></div><form data-mod-chat-form style="display:flex;gap:7px"><input data-mod-chat-input maxlength="500" placeholder="Escreva no chat…" style="min-width:0;flex:1"><button data-mod-chat-send type="submit">Enviar</button></form>';
      chatPane.appendChild(mount);state.mounts.push(mount);
      if(!readOnly){
        mount.querySelector("[data-mod-chat-form]").addEventListener("submit",sendMessage);
        mount.querySelector("[data-mod-chat-pause]").addEventListener("click",()=>setPaused(!state.paused));
        const targetSelect=mount.querySelector("[data-mod-chat-target]"),messageInput=mount.querySelector("[data-mod-chat-input]");
        const form=messageInput.closest("form"),history=mount.querySelector("[data-mod-chat-list]");
        messageInput.setAttribute("aria-label","Mensagem do chat");
        history.setAttribute("aria-label","Chat da transmissão atual");
        history.setAttribute("role","region");
        history.tabIndex=0;
        const viewport=window.visualViewport;
        if(viewport){
          const syncViewport=()=>{
            if(!mount.isConnected||!viewport.height)return;
            mount.style.setProperty("--mod-chat-visible-height",Math.round(viewport.height)+"px");
            page.style.setProperty("--mod-chat-visible-height",Math.round(viewport.height)+"px");
            if(document.activeElement!==messageInput)return;
            requestAnimationFrame(()=>{
              if(document.activeElement!==messageInput)return;
              const visibleBottom=viewport.offsetTop+viewport.height;
              if(form.getBoundingClientRect().bottom>visibleBottom+2)form.scrollIntoView({block:"nearest"});
            });
          };
          viewport.addEventListener("resize",syncViewport);
          syncViewport();
        }
        const syncMessageLimit=()=>{const selected=channelsForSend(mount,targetSelect);messageInput.maxLength=selected.some(channel=>channel.platform==="youtube")?200:500;};targetSelect.addEventListener("change",syncMessageLimit);syncMessageLimit();
      }
      const refreshChatButton=mount.querySelector("[data-mod-chat-refresh]");
      if(refreshChatButton)refreshChatButton.addEventListener("click",()=>{void loadHistory().catch(error=>setChatStatus(error.message));});
      const configureChannels=mount.querySelector("[data-mod-chat-configure]");if(configureChannels)configureChannels.addEventListener("click",()=>{const nav=document.querySelector('.dashboard-nav [data-page="links"]');if(nav)nav.click();});
      const channelSelect=mount.querySelector("[data-mod-chat-channel]");
      if(channelSelect){
        channelSelect.addEventListener("change",()=>{const list=mount.querySelector("[data-mod-chat-list]");if(list)list.scrollTop=list.scrollHeight;renderMessages();});
        for(const channel of state.channels){const option=document.createElement("option");option.value=channel.id;option.textContent=(platformName(channel.platform)+" • ")+(channel.custom_name||channel.display_name||channel.login);channelSelect.appendChild(option);}
      }
      renderMessages();
      return mount;
    }
    window.addEventListener("beforeunload",stopRealtime);
    function mountPreview(host){if(!host)return null;if(panel.parentNode===host)return panel;host.replaceChildren();host.appendChild(panel);if(host===liveView)host.appendChild(chatHost);return panel;}
    return { page, mountChat, mountPreview, setDeckVisible, mountDeckPreview(host){state.deckPreviewHost=host;void renderDeckPreview();return host;}, chatHost, load:loadChannels, stop:disconnect, setPaused, getChannels:()=>state.channels.slice(), getDeckChannels:()=>ownedChannels(), getDeckRevision:()=>state.deckRevision??null, getDeckOptions:()=>deckOptions(state.deckOptions), deckKey, saveDeck, syncDeck, setLegacyDeckSelection };
  }

  global.BobLostStudioModCenter = { createWorkspace };
})(window);
