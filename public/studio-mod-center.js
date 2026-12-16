(function installBobLostStudioModCenter(global) {
  "use strict";

  function createWorkspace(makePage) {
    const page = makePage("modcenter", "MOD CENTER", "Central de canais, prévia ao vivo e moderação.");
    page.classList.add("module-dashboard-page","modcenter-dashboard-page");
    const shell=document.createElement("div");shell.className="module-dashboard modcenter-module";
    shell.innerHTML='<aside class="module-sidebar" aria-label="Menu MOD CENTER"><div class="module-sidebar-heading"><span class="module-mark modcenter-mark">MC</span><div><b>MOD CENTER</b><small>COMMUNITY CONTROL</small></div></div><div class="module-sidebar-label">GERENCIAMENTO</div><nav class="module-sidebar-nav"><button type="button" class="module-side-link active" data-mod-view="live"><span>▣</span><span>Prévia ao vivo</span></button><button type="button" class="module-side-link" data-mod-view="chat"><span>▤</span><span>Chat unificado</span></button></nav><div class="module-sidebar-foot"><span class="module-status-dot"></span> TWITCH + YOUTUBE</div></aside><div class="module-main"><header class="module-main-header"><div><span class="module-kicker">BOB LOST STUDIO / MOD CENTER</span><h2 id="modCenterModuleTitle">Prévia ao vivo</h2><p id="modCenterModuleDescription">Acompanhe a transmissão e selecione o canal monitorado.</p></div><button type="button" class="secondary module-refresh" id="modCenterRefreshTop">↻ Atualizar</button></header><section class="module-view" data-mod-panel="live"></section><section class="module-view hidden" data-mod-panel="chat"><div class="module-section-heading"><div><span class="module-kicker">COMMUNITY MANAGEMENT</span><h3>Chat unificado</h3><p>Leia, envie e gerencie mensagens dos canais conectados.</p></div></div><div class="modcenter-chat-host"></div></section></div></div>';
    page.appendChild(shell);
    // A interface completa é renderizada localmente no Studio e usa os proxies autenticados do servidor.
    const panel = document.createElement("section");
    panel.className = "panel";
    panel.innerHTML = '<div class="row" style="justify-content:space-between;align-items:center;gap:10px;flex-wrap:wrap"><div><h2>PRÉVIA DA TRANSMISSÃO</h2><p class="small" id="modCenterLiveStatus">Carregando canais…</p></div><button type="button" class="secondary" id="modCenterRefresh">Atualizar</button></div><label class="small" for="modCenterChannel">CANAL DA PRÉVIA AO VIVO</label><select id="modCenterChannel" style="width:100%;margin:8px 0 12px"></select><div id="modCenterPlayer" style="width:100%;aspect-ratio:16/9;background:#050b0d;border-radius:12px;overflow:hidden;display:grid;place-items:center;color:#91a2aa">Aguardando canal conectado</div>';
    shell.querySelector('[data-mod-panel="live"]').appendChild(panel);
    const chatHost=shell.querySelector(".modcenter-chat-host");
    const viewTitles={live:["Prévia ao vivo","Acompanhe a transmissão e selecione o canal monitorado."],chat:["Chat unificado","Leia, envie e gerencie mensagens dos canais conectados."]};
    shell.querySelectorAll("[data-mod-view]").forEach(button=>button.addEventListener("click",()=>{const view=button.dataset.modView;shell.querySelectorAll("[data-mod-panel]").forEach(el=>el.classList.toggle("hidden",el.dataset.modPanel!==view));shell.querySelectorAll("[data-mod-view]").forEach(el=>el.classList.toggle("active",el===button));shell.querySelector("#modCenterModuleTitle").textContent=viewTitles[view][0];shell.querySelector("#modCenterModuleDescription").textContent=viewTitles[view][1];}));
    shell.querySelector("#modCenterRefreshTop").addEventListener("click",()=>{void loadChannels();});

    const channelSelect = panel.querySelector("#modCenterChannel");
    const status = panel.querySelector("#modCenterLiveStatus");
    const player = panel.querySelector("#modCenterPlayer");
    const refreshButton = panel.querySelector("#modCenterRefresh");
    const state = {
      channels: [], selectedPreview: "", messages: [], socket: null, queue: [],
      persistTimer: 0, pollTimers: new Map(), pageTokens: new Map(), liveTimer: 0,
      mounts: [], deckChannelIds: [], stopped: false, paused: false
    };

    async function api(path, options) {
      const response = await fetch(path, {
        credentials: "same-origin", cache: "no-store",
        headers: { "Content-Type": "application/json", ...(options && options.headers || {}) },
        ...(options || {})
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.message || data.error || "Falha ao acessar o MOD CENTER.");
      return data;
    }
    function selectedPreviewChannel() {
      return state.channels.find(channel => channel.id === state.selectedPreview) || null;
    }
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
    function renderMessages() {
      const channelMap = new Map(state.channels.map(channel => [channel.id, channel]));
      for(const mount of state.mounts){
        const list=mount.querySelector("[data-mod-chat-list]");if(!list)continue;list.replaceChildren();
        if(!state.messages.length){const empty=document.createElement("p");empty.className="small";empty.textContent="Aguardando mensagens da Twitch e do YouTube…";list.appendChild(empty);continue;}
        const channelFilter=mount.querySelector("[data-mod-chat-channel]")?.value||"all";
        const deckSelected=state.deckChannelIds;
        const visibleMessages=state.messages.filter(message=>(mount.dataset.readOnly?deckSelected.includes(String(message.studio_channel_id)):(channelFilter==="all"||message.studio_channel_id===channelFilter)));
        if(!visibleMessages.length){const empty=document.createElement("p");empty.className="small";empty.textContent="Nenhuma mensagem neste canal ainda.";list.appendChild(empty);continue;}
        for(const message of visibleMessages.slice(-250)){
          const channel=channelMap.get(message.studio_channel_id),item=document.createElement("article");
          item.style.cssText="display:grid;grid-template-columns:minmax(0,1fr) auto;gap:8px;padding:9px 10px;border-bottom:1px solid rgba(145,162,170,.14);font-size:13px";
          const body=document.createElement("div"),meta=document.createElement("div");meta.style.cssText="display:flex;gap:7px;align-items:center;flex-wrap:wrap;font-size:10px;color:#91a2aa";
          const platform=document.createElement("span");platform.textContent=channel?(channel.platform==="twitch"?"TWITCH":"YOUTUBE"):"CHAT";platform.style.cssText="font-weight:700;letter-spacing:.06em";
          const channelName=document.createElement("span");channelName.textContent=channel?(channel.custom_name||channel.display_name||channel.login):"";meta.append(platform,channelName);
          const author=document.createElement("strong");author.textContent=message.author_name||"Usuário";
          const content=document.createElement("p");content.style.cssText="margin:3px 0 0;white-space:pre-wrap;overflow-wrap:anywhere";content.textContent=message.content||"";body.append(meta,author,content);
          if(!mount.dataset.readOnly){const actions=document.createElement("div");actions.style.cssText="display:flex;flex-wrap:wrap;gap:4px;align-self:start";const remove=document.createElement("button");remove.type="button";remove.className="secondary";remove.textContent="Excluir";remove.title="Excluir mensagem na plataforma";remove.style.cssText="padding:4px 7px";remove.addEventListener("click",()=>removeMessage(message));actions.appendChild(remove);if(message.author_platform_id){for(const [label,action] of [["Timeout","timeout"],["Banir","ban"]]){const control=document.createElement("button");control.type="button";control.className="secondary";control.textContent=label;control.style.cssText="padding:4px 7px";control.addEventListener("click",()=>moderateMessage(message,action));actions.appendChild(control);}}item.append(body,actions);}
          else item.append(body);
          list.appendChild(item);
        }
        list.scrollTop=list.scrollHeight;
      }
    }
    async function loadHistory() {
      const channels = state.channels.slice();
      const results = await Promise.allSettled(channels.map(async channel => {
        const data = await api("/api/mod-center/chat/messages?"+new URLSearchParams({channelId:channel.id,limit:"500"}));
        return (data.messages || []).map(message => ({...message,studio_channel_id:channel.id}));
      }));
      const successful = results.filter(result=>result.status==="fulfilled").flatMap(result=>result.value);
      addMessages(successful);
      const failed = results.filter(result=>result.status==="rejected").length;
      if(failed)setChatStatus("Histórico parcial: "+failed+" canal(is) indisponível(is).");
    }
    async function refreshLive() {
      const channel = selectedPreviewChannel(); if (!channel) return;
      try {
        const data = await api("/api/mod-center/live?"+new URLSearchParams({channelId:channel.id}));
        if (selectedPreviewChannel()?.id !== channel.id) return;
        if (data.status === "live") {
          setLiveStatus("AO VIVO • " + (data.title || channel.display_name));
          let src = "";
          if (channel.platform === "youtube" && data.videoId) src = "https://www.youtube.com/embed/"+encodeURIComponent(data.videoId)+"?autoplay=0";
          if (channel.platform === "twitch") {
            const url = new URL("https://player.twitch.tv/");
            url.search = new URLSearchParams({channel:channel.login || channel.display_name,parent:location.hostname,autoplay:"false"}).toString();
            src = url.toString();
          }
          player.replaceChildren();
          if (src) { const frame=document.createElement("iframe");frame.src=src;frame.title="Prévia da transmissão "+channel.display_name;frame.allow="autoplay; fullscreen; picture-in-picture";frame.allowFullscreen=true;frame.referrerPolicy=channel.platform==="youtube"?"strict-origin-when-cross-origin":"no-referrer";frame.style.cssText="width:100%;height:100%;border:0";player.appendChild(frame); }
        } else if (data.status === "offline") {
          setLiveStatus(channel.display_name+" • Offline");
          player.textContent = "A plataforma confirmou que este canal não está ao vivo.";
        } else {
          setLiveStatus("Não foi possível confirmar o estado da transmissão.");
          player.textContent = "A plataforma retornou um estado inesperado. Toque em Atualizar para tentar novamente.";
        }
      } catch (error) { if (selectedPreviewChannel()?.id !== channel.id) return; if(channel.platform==="youtube"&&channel.provider_id){setLiveStatus("Prévia direta do YouTube • verificação da API indisponível.");const frame=document.createElement("iframe");frame.src="https://www.youtube.com/embed/live_stream?channel="+encodeURIComponent(channel.provider_id);frame.title="Prévia ao vivo do YouTube";frame.allow="autoplay; encrypted-media; picture-in-picture; fullscreen";frame.allowFullscreen=true;frame.referrerPolicy="strict-origin-when-cross-origin";frame.style.cssText="width:100%;height:100%;border:0";player.replaceChildren(frame);return;}setLiveStatus(error.message);player.textContent = "Não foi possível carregar a prévia."; }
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
      return { channelLogin:match[3].toLowerCase(), id:tags.id, userId:tags["user-id"] || "", author:tags["display-name"] || tags.login || match[2], content:match[4], time:new Date(stamp).toISOString(), kind:"chat" };
    }
    function flushTwitchQueue() {
      if (!state.queue.length) return;
      const batches = new Map();
      for (const message of state.queue.splice(0)) {
        if (!batches.has(message.channelId)) batches.set(message.channelId, []);
        batches.get(message.channelId).push(message.message);
      }
      for (const [channelId, messages] of batches) {
        const chunks = [];
        for (let i=0;i<messages.length;i+=100) chunks.push(messages.slice(i,i+100));
        for (const batch of chunks) {
          void api("/api/mod-center/chat/ingest",{method:"POST",body:JSON.stringify({channelId,messages:batch})})
            .catch(error=>{if(state.channels.some(channel=>channel.id===channelId))state.queue.push(...batch.map(message=>({channelId,message})));setChatStatus("Mensagens não registradas no MOD CENTER: "+error.message);});
        }
      }
    }
    function connectTwitch(channels) {
      if (!channels.length) return;
      const byLogin = new Map(channels.map(channel => [String(channel.login || "").toLowerCase(), channel]));
      const socket = new WebSocket("wss://irc-ws.chat.twitch.tv:443"); state.socket = socket;
      socket.onopen = () => {
        socket.send("CAP REQ :twitch.tv/tags twitch.tv/commands");
        socket.send("NICK justinfan"+(100000+Math.floor(Math.random()*899999)));
        for (const channel of channels) if(channel.login) socket.send("JOIN #"+String(channel.login).toLowerCase());
        setChatStatus("Chat unificado conectado • Twitch e YouTube.");
      };
      socket.onmessage = event => {
        for (const line of String(event.data).split("\r\n")) {
          if (line.startsWith("PING")) { socket.send(line.replace("PING","PONG")); continue; }
          const parsed = parseTwitch(line); if (!parsed) continue;
          const channel = byLogin.get(parsed.channelLogin); if (!channel) continue;
          const message = {id:parsed.id,author:parsed.author,content:parsed.content,time:parsed.time,kind:parsed.kind};
          state.queue.push({channelId:channel.id,message});
          addMessages([{provider_message_id:message.id,author_name:message.author,content:message.content,received_at:message.time,platform:"twitch",studio_channel_id:channel.id}]);
        }
      };
      socket.onerror = () => { if (state.socket===socket) setChatStatus("Falha na conexão Twitch; o histórico continua disponível."); };
      socket.onclose = () => { if (state.socket===socket) setChatStatus("Chat Twitch desconectado; o YouTube continua ativo."); };
      state.persistTimer = setInterval(flushTwitchQueue,3000);
    }
    async function pollYouTube(channel) {
      if (state.paused || !state.channels.some(item=>item.id===channel.id)) return;
      try {
        const query = new URLSearchParams({channelId:channel.id});
        const pageToken=state.pageTokens.get(channel.id);if(pageToken)query.set("pageToken",pageToken);
        const data = await api("/api/mod-center/chat/poll?"+query.toString());
        if (!state.channels.some(item=>item.id===channel.id)) return;
        if(data.nextPageToken)state.pageTokens.set(channel.id,data.nextPageToken);else state.pageTokens.delete(channel.id);
        if (data.messages && data.messages.length) {
          addMessages(data.messages.map(message=>({provider_message_id:message.id,author_name:message.author,content:message.content,author_platform_id:message.userId,received_at:message.time,platform:"youtube",studio_channel_id:channel.id,kind:message.kind})));
        }
        if(state.paused)return;
        const delay=Math.max(3000,data.pollingIntervalMillis||5000);
        state.pollTimers.set(channel.id,setTimeout(()=>pollYouTube(channel),delay));
      } catch (error) {
        if (state.paused || !state.channels.some(item=>item.id===channel.id)) return;
        setChatStatus("Falha no chat YouTube: "+error.message);
        state.pollTimers.set(channel.id,setTimeout(()=>pollYouTube(channel),10000));
      }
    }
    function stopRealtime() {
      state.stopped = true;
      if (state.socket) { try { state.socket.close(); } catch {} state.socket = null; }
      if (state.persistTimer) { clearInterval(state.persistTimer); state.persistTimer = 0; }
      for (const timer of state.pollTimers.values()) clearTimeout(timer);
      state.pollTimers.clear(); state.pageTokens.clear();
      if(state.liveTimer){clearInterval(state.liveTimer);state.liveTimer=0;}
      flushTwitchQueue();
    }
    function setPaused(paused) {
      state.paused=Boolean(paused);
      if(state.paused){
        if(state.socket){try{state.socket.close();}catch{}state.socket=null;}
        if(state.persistTimer){clearInterval(state.persistTimer);state.persistTimer=0;}
        for(const timer of state.pollTimers.values())clearTimeout(timer);
        state.pollTimers.clear();flushTwitchQueue();
        setChatStatus("Recebimento pausado • histórico preservado.");
      }else{
        connectTwitch(state.channels.filter(channel=>channel.platform==="twitch"));
        for(const channel of state.channels.filter(channel=>channel.platform==="youtube"))void pollYouTube(channel);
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
    function channelsForSend(mount,target){if(target.value==="custom")return Array.from(mount.querySelectorAll("[data-send-channel]:checked")).map(input=>state.channels.find(channel=>channel.id===input.value)).filter(Boolean);return target.value==="both"?state.channels.slice():target.value==="twitch"||target.value==="youtube"?state.channels.filter(channel=>channel.platform===target.value):state.channels.filter(channel=>channel.id===target.value.replace(/^channel:/,""));}
    async function sendMessage(event) {
      event.preventDefault();
      const mount=event.currentTarget.closest(".studio-mod-chat");
      const input=mount.querySelector("[data-mod-chat-input]");
      const target=mount.querySelector("[data-mod-chat-target]");
      const button=mount.querySelector("[data-mod-chat-send]");
      const message=input.value.trim();if(!message)return;
      const channels=channelsForSend(mount,target);
      if(!channels.length){setChatStatus("Não há canais conectados para este destino.");return;}
      if(channels.some(channel=>channel.platform==="youtube")&&message.length>200){setChatStatus("Para enviar também ao YouTube, use até 200 caracteres.");return;}
      button.disabled=true;
      try {
        const results=await Promise.allSettled(channels.map(channel=>api("/api/mod-center/chat/send",{method:"POST",body:JSON.stringify({channelId:channel.id,message})})));
        const sent=results.filter(result=>result.status==="fulfilled").length;
        const failed=results.length-sent;
        if(sent){input.value="";setChatStatus(failed?"Mensagem enviada para "+sent+" canal(is); "+failed+" falharam.":"Mensagem enviada para "+sent+" canal(is).");}
        else setChatStatus("Falha ao enviar: "+results.map(result=>result.status==="rejected"?result.reason.message:"").filter(Boolean).join(" • "));
      } finally { button.disabled=false; }
    }
    async function selectPreviewChannel(id) {
      state.selectedPreview=id;channelSelect.value=id;
      await refreshLive();
    }
    async function loadChannels() {
      stopRealtime();
      try {
        const data=await api("/api/mod-center/channels");
        state.channels=Array.from(new Map((data.channels||[]).filter(channel=>channel.platform==="twitch"||channel.platform==="youtube").map(channel=>[channel.platform+":"+String(channel.provider_id||channel.id),channel])).values());
        channelSelect.replaceChildren();
        for(const channel of state.channels){const option=document.createElement("option");option.value=channel.id;option.textContent=(channel.platform==="twitch"?"Twitch • ":"YouTube • ")+(channel.custom_name||channel.display_name||channel.login);channelSelect.appendChild(option);}
        for(const mount of state.mounts){const target=mount.querySelector("[data-mod-chat-target]");if(target){const hasTwitch=state.channels.some(channel=>channel.platform==="twitch"),hasYouTube=state.channels.some(channel=>channel.platform==="youtube");target.replaceChildren();for(const [value,label] of [["both","Todos os canais conectados"],["twitch","Todos os canais Twitch"],["youtube","Todos os canais YouTube"]]){if(value==="both"||(value==="twitch"&&hasTwitch)||(value==="youtube"&&hasYouTube)){const option=document.createElement("option");option.value=value;option.textContent=label;target.appendChild(option);}}const customOption=document.createElement("option");customOption.value="custom";customOption.textContent="Selecionar canais específicos…";target.appendChild(customOption);for(const channel of state.channels){const option=document.createElement("option");option.value="channel:"+channel.id;option.textContent="Somente "+(channel.platform==="twitch"?"Twitch":"YouTube")+" · "+(channel.custom_name||channel.display_name||channel.login);target.appendChild(option);}target.value=hasTwitch&&hasYouTube?"both":hasTwitch?"twitch":"youtube";let choices=mount.querySelector("[data-send-channel-list]");if(!choices){choices=document.createElement("div");choices.dataset.sendChannelList="true";choices.style.cssText="display:none;max-height:150px;overflow:auto;padding:8px;border:1px solid rgba(145,162,170,.2);border-radius:8px";target.parentElement.appendChild(choices);}choices.replaceChildren();for(const channel of state.channels){const label=document.createElement("label");label.style.cssText="display:flex;align-items:center;gap:8px;padding:5px 2px";const check=document.createElement("input");check.type="checkbox";check.value=channel.id;check.dataset.sendChannel="true";check.checked=true;check.addEventListener("change",()=>{const input=mount.querySelector("[data-mod-chat-input]");if(input){const selected=channelsForSend(mount,target);input.maxLength=selected.some(item=>item.platform==="youtube")?200:500;}});label.append(check,document.createTextNode((channel.platform==="twitch"?"Twitch • ":"YouTube • ")+(channel.custom_name||channel.display_name||channel.login)));choices.appendChild(label);}target.addEventListener("change",()=>{choices.style.display=target.value==="custom"?"block":"none";const input=mount.querySelector("[data-mod-chat-input]");if(input){const selected=channelsForSend(mount,target);input.maxLength=selected.some(item=>item.platform==="youtube")?200:500;}});const input=mount.querySelector("[data-mod-chat-input]");if(input){const includesYouTube=target.value==="both"?state.channels.some(channel=>channel.platform==="youtube"):target.value==="youtube"||target.value.startsWith("channel:")&&state.channels.find(channel=>channel.id===target.value.slice(8))?.platform==="youtube";input.maxLength=includesYouTube?200:500;}}
          const channelFilter=mount.querySelector("[data-mod-chat-channel]");if(channelFilter){const previous=channelFilter.value;channelFilter.replaceChildren();const all=document.createElement("option");all.value="all";all.textContent="Todos os canais";channelFilter.appendChild(all);for(const channel of state.channels){const option=document.createElement("option");option.value=channel.id;option.textContent=(channel.platform==="twitch"?"Twitch • ":"YouTube • ")+(channel.custom_name||channel.display_name||channel.login);channelFilter.appendChild(option);}channelFilter.value=state.channels.some(channel=>channel.id===previous)?previous:"all";}
        }
        if(!state.channels.length){state.messages=[];renderMessages();setStatus("Nenhum canal configurado no MOD CENTER.");player.textContent="Adicione seus canais no MOD CENTER.";return true;}
        state.messages=[];state.paused=false;renderMessages();
        const previous=state.selectedPreview;state.selectedPreview=state.channels.some(channel=>channel.id===previous)?previous:state.channels[0].id;
        await loadHistory();await refreshLive();
        connectTwitch(state.channels.filter(channel=>channel.platform==="twitch"));
        for(const channel of state.channels.filter(channel=>channel.platform==="youtube"))void pollYouTube(channel);
        state.liveTimer=setInterval(()=>{if(selectedPreviewChannel())void refreshLive();},30000);
        setChatStatus("Chat unificado ativo • "+state.channels.length+" canal(is).");
        return true;
      }catch(error){state.channels=[];state.messages=[];state.queue=[];state.selectedPreview="";channelSelect.replaceChildren();renderMessages();setStatus("Conexão indisponível: "+error.message);player.textContent="Autorize Twitch ou YouTube na aba Conexões do Studio.";return false;}
    }
    function disconnect() {
      state.channels=[];state.queue=[];stopRealtime();state.messages=[];state.selectedPreview="";channelSelect.replaceChildren();player.textContent="Autorize Twitch ou YouTube na aba Conexões do Studio.";renderMessages();setStatus("MOD CENTER desconectado.");
    }
    channelSelect.addEventListener("change",()=>selectPreviewChannel(channelSelect.value));
    refreshButton.addEventListener("click",()=>{void loadChannels();});
    function mountChat(chatPane, options={}) {
      const readOnly=Boolean(options.readOnly);
      const oldControls=chatPane.querySelector(".studio-chat-toolbar");if(oldControls)oldControls.remove();
      const oldHint=chatPane.querySelector(".studio-chat-hint");if(oldHint)oldHint.remove();
      const mount=document.createElement("section");mount.className="studio-mod-chat";mount.dataset.readOnly=String(readOnly);mount.style.cssText="display:flex;flex-direction:column;gap:9px;min-height:0;height:100%;overflow:hidden";
      mount.innerHTML=readOnly
        ? '<div data-mod-chat-list style="flex:1;min-height:0;overflow:auto;background:rgba(0,0,0,.16);border-radius:10px;padding:6px"></div>'
        : '<div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap"><strong>CHAT UNIFICADO • MOD CENTER</strong><label class="small" style="min-width:145px;flex:1">FILTRAR CANAL<select data-mod-chat-channel style="width:100%;margin-top:4px"><option value="all">Todos os canais</option></select></label><div style="display:flex;gap:6px"><button type="button" class="secondary" data-mod-chat-pause aria-pressed="false">Ⅱ Pausar</button><button type="button" class="secondary" data-mod-chat-refresh>↻</button></div></div><div data-mod-chat-status class="small" aria-live="polite">Conectando ao MOD CENTER…</div><label class="small">ENVIAR PARA<select data-mod-chat-target style="width:100%;margin-top:5px"><option value="both">Todos os canais conectados</option></select></label><div data-mod-chat-list style="flex:1;min-height:0;max-height:58vh;overflow:auto;background:rgba(0,0,0,.16);border-radius:10px;padding:6px"></div><form data-mod-chat-form style="display:flex;gap:7px"><input data-mod-chat-input maxlength="500" placeholder="Escreva no chat…" style="min-width:0;flex:1"><button data-mod-chat-send type="submit">Enviar</button></form>';
      chatPane.appendChild(mount);state.mounts.push(mount);
      if(!readOnly){
        mount.querySelector("[data-mod-chat-form]").addEventListener("submit",sendMessage);
        mount.querySelector("[data-mod-chat-pause]").addEventListener("click",()=>setPaused(!state.paused));
        const targetSelect=mount.querySelector("[data-mod-chat-target]"),messageInput=mount.querySelector("[data-mod-chat-input]");
        const syncMessageLimit=()=>{const selected=channelsForSend(mount,targetSelect);messageInput.maxLength=selected.some(channel=>channel.platform==="youtube")?200:500;};targetSelect.addEventListener("change",syncMessageLimit);syncMessageLimit();
      }
      const refreshChatButton=mount.querySelector("[data-mod-chat-refresh]");
      if(refreshChatButton)refreshChatButton.addEventListener("click",()=>{void loadHistory().catch(error=>setChatStatus(error.message));});
      const configureChannels=mount.querySelector("[data-mod-chat-configure]");if(configureChannels)configureChannels.addEventListener("click",()=>{const nav=document.querySelector('.dashboard-nav [data-page="links"]');if(nav)nav.click();});
      const channelSelect=mount.querySelector("[data-mod-chat-channel]");
      if(channelSelect){
        channelSelect.addEventListener("change",renderMessages);
        for(const channel of state.channels){const option=document.createElement("option");option.value=channel.id;option.textContent=(channel.platform==="twitch"?"Twitch • ":"YouTube • ")+(channel.custom_name||channel.display_name||channel.login);channelSelect.appendChild(option);}
      }
      renderMessages();
      return mount;
    }
    window.addEventListener("beforeunload",stopRealtime);
    function mountPreview(host){if(!host)return null;host.replaceChildren();host.appendChild(panel);return panel;}
    return { page, mountChat, mountPreview, chatHost, load:loadChannels, stop:disconnect, setPaused, getChannels:()=>state.channels.slice(), setDeckChannels(ids){state.deckChannelIds=Array.from(new Set((ids||[]).map(String)));renderMessages();} };
  }

  global.BobLostStudioModCenter = { createWorkspace };
})(window);
