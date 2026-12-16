(function installBobLostStudioModCenter(global) {
  "use strict";

  function createWorkspace(makePage) {
    const page = makePage("modcenter", "MOD CENTER", "Central de canais, prévia ao vivo e moderação.");
    page.classList.add("module-dashboard-page","modcenter-dashboard-page");
    const shell=document.createElement("div");shell.className="module-dashboard modcenter-module";
    shell.innerHTML='<aside class="module-sidebar" aria-label="Menu MOD CENTER"><div class="module-sidebar-heading"><span class="module-mark modcenter-mark">MC</span><div><b>MOD CENTER</b><small>COMMUNITY CONTROL</small></div></div><div class="module-sidebar-label">GERENCIAMENTO</div><nav class="module-sidebar-nav"><button type="button" class="module-side-link active" data-mod-view="live"><span>▣</span><span>Prévia ao vivo</span></button><button type="button" class="module-side-link" data-mod-view="chat"><span>▤</span><span>Chat unificado</span></button><button type="button" class="module-side-link" data-mod-view="channels"><span>♙</span><span>Canais</span></button><button type="button" class="module-side-link" data-mod-view="events"><span>◷</span><span>Eventos</span></button><button type="button" class="module-side-link" data-mod-view="settings"><span>⚙</span><span>Configurações</span></button></nav><div class="module-sidebar-foot"><span class="module-status-dot"></span> TWITCH + YOUTUBE</div></aside><div class="module-main"><header class="module-main-header"><div><span class="module-kicker">BOB LOST STUDIO / MOD CENTER</span><h2 id="modCenterModuleTitle">Prévia ao vivo</h2><p id="modCenterModuleDescription">Acompanhe a transmissão e selecione o canal monitorado.</p></div><button type="button" class="secondary module-refresh" id="modCenterRefreshTop">↻ Atualizar</button></header><section class="module-view" data-mod-panel="live"></section><section class="module-view hidden" data-mod-panel="chat"><div class="module-section-heading"><div><span class="module-kicker">COMMUNITY MANAGEMENT</span><h3>Chat unificado</h3><p>Leia, envie e gerencie mensagens dos canais conectados.</p></div></div><div class="modcenter-chat-host"></div></section><section class="module-view hidden" data-mod-panel="channels"><div class="module-section-heading"><div><span class="module-kicker">CHANNEL MANAGEMENT</span><h3>Gerenciar canais</h3><p>Adicione canais Twitch e YouTube, personalize nomes, favoritos e ordem.</p></div></div><form data-mod-channel-form class="panel" style="display:grid;gap:10px"><label>PLATAFORMA<select data-mod-channel-platform><option value="twitch">Twitch</option><option value="youtube">YouTube</option></select></label><label>CANAL / URL<input data-mod-channel-input maxlength="500" placeholder="@canal ou URL do canal" required></label><label>NOME PERSONALIZADO (OPCIONAL)<input data-mod-channel-name maxlength="80" placeholder="Nome exibido no Studio"></label><button type="submit" data-mod-channel-add>＋ Adicionar canal</button><p class="small" data-mod-channel-status aria-live="polite">Os canais adicionados ficam vinculados à autorização da respectiva plataforma.</p></form><div data-mod-channel-list class="panel" style="margin-top:12px"><p class="small">Carregando canais…</p></div></section><section class="module-view hidden" data-mod-panel="events"><div class="module-section-heading"><div><span class="module-kicker">ACTIVITY LOG</span><h3>Eventos do MOD CENTER</h3><p>Histórico de ações, mensagens enviadas, moderação e canais.</p></div><button type="button" class="secondary" data-mod-events-refresh>↻ Atualizar</button></div><div data-mod-events-list class="panel"><p class="small">Carregando eventos…</p></div></section><section class="module-view hidden" data-mod-panel="settings"><div class="module-section-heading"><div><span class="module-kicker">WORKSPACE SETTINGS</span><h3>Configurações</h3><p>Preferências do chat e identificação do seu espaço de trabalho.</p></div></div><form data-mod-profile-form class="panel" style="display:grid;gap:10px"><h4>Perfil do MOD CENTER</h4><label>Nome de exibição<input data-mod-profile-name maxlength="80" required></label><button type="submit">Salvar perfil</button><p class="small" data-mod-profile-status aria-live="polite"></p></form><form data-mod-preferences-form class="panel" style="display:grid;gap:12px;margin-top:12px"><h4>Preferências do chat</h4><label><input type="checkbox" data-mod-pref-links> Destacar links nas mensagens</label><label><input type="checkbox" data-mod-pref-caps> Destacar mensagens em letras maiúsculas</label><label><input type="checkbox" data-mod-pref-notifications> Ativar notificações de eventos</label><button type="submit">Salvar preferências</button><p class="small" data-mod-pref-status aria-live="polite"></p></form></section></div></div>';
    page.appendChild(shell);
    // A interface completa é renderizada localmente no Studio e usa os proxies autenticados do servidor.
    const panel = document.createElement("section");
    panel.className = "panel";
    panel.innerHTML = '<div class="row" style="justify-content:space-between;align-items:center;gap:10px;flex-wrap:wrap"><div><h2>PRÉVIA DA TRANSMISSÃO</h2><p class="small" id="modCenterLiveStatus">Carregando canais…</p></div><button type="button" class="secondary" id="modCenterRefresh">Atualizar</button></div><label class="small" for="modCenterChannel">CANAL DA PRÉVIA AO VIVO</label><select id="modCenterChannel" style="width:100%;margin:8px 0 12px"></select><div id="modCenterPlayer" style="width:100%;aspect-ratio:16/9;background:#050b0d;border-radius:12px;overflow:hidden;display:grid;place-items:center;color:#91a2aa">Aguardando canal conectado</div>';
    shell.querySelector('[data-mod-panel="live"]').appendChild(panel);
    const chatHost=shell.querySelector(".modcenter-chat-host");
    const viewTitles={live:["Prévia ao vivo","Acompanhe a transmissão e selecione o canal monitorado."],chat:["Chat unificado","Leia, envie e gerencie mensagens dos canais conectados."],channels:["Gerenciar canais","Adicione, organize e personalize os canais monitorados."],events:["Eventos","Acompanhe o histórico de atividade e moderação."],settings:["Configurações","Ajuste as preferências do chat e o perfil do MOD CENTER."]};
    shell.querySelectorAll("[data-mod-view]").forEach(button=>button.addEventListener("click",()=>{const view=button.dataset.modView;shell.querySelectorAll("[data-mod-panel]").forEach(el=>el.classList.toggle("hidden",el.dataset.modPanel!==view));shell.querySelectorAll("[data-mod-view]").forEach(el=>el.classList.toggle("active",el===button));shell.querySelector("#modCenterModuleTitle").textContent=viewTitles[view][0];shell.querySelector("#modCenterModuleDescription").textContent=viewTitles[view][1];}));bindWorkspaceControls();
    shell.querySelector("#modCenterRefreshTop").addEventListener("click",()=>{void loadChannels();});

    const channelSelect = panel.querySelector("#modCenterChannel");
    const status = panel.querySelector("#modCenterLiveStatus");
    const player = panel.querySelector("#modCenterPlayer");
    const refreshButton = panel.querySelector("#modCenterRefresh");
    const state = {
      channels: [], selectedPreview: "", messages: [], socket: null, queue: [],
      persistTimer: 0, pollTimers: new Map(), pageTokens: new Map(), liveTimer: 0,
      mounts: [], stopped: false, paused: false, workspace: null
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
    function renderWorkspacePanels() {
      const channelList=shell.querySelector("[data-mod-channel-list]");
      if(channelList){
        channelList.replaceChildren();
        if(!state.channels.length){const empty=document.createElement("p");empty.className="small";empty.textContent="Nenhum canal cadastrado. Autorize Twitch ou YouTube e adicione um canal.";channelList.appendChild(empty);}
        state.channels.forEach((channel,index)=>{
          const row=document.createElement("article");row.style.cssText="display:flex;gap:9px;align-items:center;justify-content:space-between;flex-wrap:wrap;padding:10px 0;border-bottom:1px solid rgba(145,162,170,.14)";
          const info=document.createElement("div");info.style.cssText="min-width:0;flex:1";
          const name=document.createElement("strong");name.textContent=channel.custom_name||channel.display_name||channel.login;
          const meta=document.createElement("p");meta.className="small";meta.style.margin="3px 0 0";meta.textContent=(channel.platform==="twitch"?"TWITCH":"YOUTUBE")+" • "+(channel.login||channel.provider_id);
          info.append(name,meta);
          const actions=document.createElement("div");actions.style.cssText="display:flex;gap:5px;flex-wrap:wrap";
          const makeButton=(label,title,handler)=>{const b=document.createElement("button");b.type="button";b.className="secondary";b.textContent=label;b.title=title;b.style.cssText="padding:6px 9px";b.addEventListener("click",handler);actions.appendChild(b);};
          makeButton(channel.favorite?"★":"☆",channel.favorite?"Remover favorito":"Marcar favorito",async()=>{await api("/api/mod-center/channels/update",{method:"POST",body:JSON.stringify({id:channel.id,favorite:!channel.favorite})});await loadChannels();});
          makeButton("✎","Renomear canal",async()=>{const value=prompt("Nome para exibir no Studio:",channel.custom_name||channel.display_name||"");if(value===null)return;await api("/api/mod-center/channels/update",{method:"POST",body:JSON.stringify({id:channel.id,custom_name:value})});await loadChannels();});
          makeButton("↑","Mover para cima",async()=>{if(index===0)return;const ids=state.channels.map(c=>c.id);[ids[index-1],ids[index]]=[ids[index],ids[index-1]];await api("/api/mod-center/channels/reorder",{method:"POST",body:JSON.stringify({ids})});await loadChannels();});
          makeButton("↓","Mover para baixo",async()=>{if(index===state.channels.length-1)return;const ids=state.channels.map(c=>c.id);[ids[index+1],ids[index]]=[ids[index],ids[index+1]];await api("/api/mod-center/channels/reorder",{method:"POST",body:JSON.stringify({ids})});await loadChannels();});
          makeButton("Excluir","Remover canal",async()=>{if(!confirm("Remover "+(channel.custom_name||channel.display_name)+" da lista do MOD CENTER?"))return;await api("/api/mod-center/channels/remove",{method:"POST",body:JSON.stringify({id:channel.id})});await loadChannels();});
          row.append(info,actions);channelList.appendChild(row);
        });
      }
      const eventsList=shell.querySelector("[data-mod-events-list]");
      if(eventsList){eventsList.replaceChildren();const events=state.workspace?.events||[];if(!events.length){const p=document.createElement("p");p.className="small";p.textContent="Nenhum evento registrado ainda.";eventsList.appendChild(p);}for(const event of events){const row=document.createElement("article");row.style.cssText="padding:9px 0;border-bottom:1px solid rgba(145,162,170,.14)";const title=document.createElement("strong");title.textContent=(event.platform||"STUDIO").toUpperCase()+" • "+(event.kind||"evento");const desc=document.createElement("p");desc.className="small";desc.style.margin="3px 0";desc.textContent=event.description||"";const time=document.createElement("time");time.className="small";time.textContent=event.created_at?new Date(event.created_at).toLocaleString():"";row.append(title,desc,time);eventsList.appendChild(row);}}
      const profile=shell.querySelector("[data-mod-profile-name]");if(profile&&document.activeElement!==profile)profile.value=state.workspace?.profile?.display_name||"";
      const prefs=state.workspace?.preferences||{};
      for(const [key,selector] of [["highlight_links","[data-mod-pref-links]"],["highlight_caps","[data-mod-pref-caps]"],["notifications","[data-mod-pref-notifications]"]]){const el=shell.querySelector(selector);if(el&&document.activeElement!==el)el.checked=Boolean(prefs[key]);}
    }
    async function refreshWorkspacePanels(){
      try{state.workspace=await api("/api/mod-center/workspace");renderWorkspacePanels();}
      catch(error){const el=shell.querySelector("[data-mod-channel-status]");if(el)el.textContent="Não foi possível carregar as configurações: "+error.message;}
    }
    function bindWorkspaceControls(){
      const channelForm=shell.querySelector("[data-mod-channel-form]");
      channelForm?.addEventListener("submit",async event=>{event.preventDefault();const button=channelForm.querySelector("[data-mod-channel-add]"),status=channelForm.querySelector("[data-mod-channel-status]");button.disabled=true;status.textContent="Adicionando canal…";try{const platform=channelForm.querySelector("[data-mod-channel-platform]").value,input=channelForm.querySelector("[data-mod-channel-input]").value.trim(),custom_name=channelForm.querySelector("[data-mod-channel-name]").value.trim();await api("/api/mod-center/channels/add",{method:"POST",body:JSON.stringify({platform,input,custom_name})});channelForm.reset();status.textContent="Canal adicionado.";await loadChannels();}catch(error){status.textContent="Não foi possível adicionar: "+error.message;}finally{button.disabled=false;}});
      shell.querySelector("[data-mod-events-refresh]")?.addEventListener("click",()=>void refreshWorkspacePanels());
      shell.querySelector("[data-mod-profile-form]")?.addEventListener("submit",async event=>{event.preventDefault();const status=shell.querySelector("[data-mod-profile-status]");try{await api("/api/mod-center/profile",{method:"POST",body:JSON.stringify({display_name:shell.querySelector("[data-mod-profile-name]").value})});status.textContent="Perfil salvo." ;await refreshWorkspacePanels();}catch(error){status.textContent=error.message;}});
      shell.querySelector("[data-mod-preferences-form]")?.addEventListener("submit",async event=>{event.preventDefault();const status=shell.querySelector("[data-mod-pref-status]");const value={highlight_links:shell.querySelector("[data-mod-pref-links]").checked,highlight_caps:shell.querySelector("[data-mod-pref-caps]").checked,notifications:shell.querySelector("[data-mod-pref-notifications]").checked};try{await api("/api/mod-center/preferences",{method:"POST",body:JSON.stringify(value)});status.textContent="Preferências salvas." ;await refreshWorkspacePanels();}catch(error){status.textContent=error.message;}});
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
        let deckSelected=null;
        if(mount.dataset.readOnly){try{const raw=localStorage.getItem("bobLostDeckChatChannelIds");if(raw!==null)deckSelected=JSON.parse(raw).map(String);}catch{deckSelected=null;}}
        const visibleMessages=state.messages.filter(message=>(mount.dataset.readOnly?(deckSelected===null||deckSelected.includes(String(message.studio_channel_id))):(channelFilter==="all"||message.studio_channel_id===channelFilter)));
        if(!visibleMessages.length){const empty=document.createElement("p");empty.className="small";empty.textContent="Nenhuma mensagem neste canal ainda.";list.appendChild(empty);continue;}
        for(const message of visibleMessages.slice(-250)){
          const channel=channelMap.get(message.studio_channel_id),item=document.createElement("article");
          item.style.cssText="display:grid;grid-template-columns:minmax(0,1fr) auto;gap:8px;padding:9px 10px;border-bottom:1px solid rgba(145,162,170,.14);font-size:13px";
          const body=document.createElement("div"),meta=document.createElement("div");meta.style.cssText="display:flex;gap:7px;align-items:center;flex-wrap:wrap;font-size:10px;color:#91a2aa";
          const platform=document.createElement("span");platform.textContent=channel?(channel.platform==="twitch"?"TWITCH":"YOUTUBE"):"CHAT";platform.style.cssText="font-weight:700;letter-spacing:.06em";
          const channelName=document.createElement("span");channelName.textContent=channel?(channel.custom_name||channel.display_name||channel.login):"";meta.append(platform,channelName);
          const author=document.createElement("strong");author.textContent=message.author_name||"Usuário";
          const content=document.createElement("p");content.style.cssText="margin:3px 0 0;white-space:pre-wrap;overflow-wrap:anywhere";content.textContent=message.content||"";body.append(meta,author,content);
          if(!mount.dataset.readOnly)item.append(body,(()=>{const remove=document.createElement("button");remove.type="button";remove.className="secondary";remove.textContent="Excluir";remove.title="Excluir mensagem na plataforma";remove.style.cssText="padding:4px 7px;align-self:start";remove.addEventListener("click",()=>removeMessage(message));return remove;})());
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
          if (src) { const frame=document.createElement("iframe");frame.src=src;frame.title="Prévia da transmissão "+channel.display_name;frame.allow="autoplay; fullscreen; picture-in-picture";frame.allowFullscreen=true;frame.referrerPolicy="no-referrer";frame.style.cssText="width:100%;height:100%;border:0";player.appendChild(frame); }
        } else {
          setLiveStatus(channel.display_name+" • Offline");
          player.textContent = "Este canal não está ao vivo no momento.";
        }
      } catch (error) { if (selectedPreviewChannel()?.id !== channel.id) return; setLiveStatus(error.message); player.textContent = "Não foi possível carregar a prévia."; }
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
      return { channelLogin:match[3].toLowerCase(), id:tags.id, author:tags["display-name"] || tags.login || match[2], content:match[4], time:new Date(stamp).toISOString(), kind:"chat" };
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
          addMessages(data.messages.map(message=>({provider_message_id:message.id,author_name:message.author,content:message.content,received_at:message.time,platform:"youtube",studio_channel_id:channel.id,kind:message.kind})));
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
    async function sendMessage(event) {
      event.preventDefault();
      const mount=event.currentTarget.closest(".studio-mod-chat");
      const input=mount.querySelector("[data-mod-chat-input]");
      const target=mount.querySelector("[data-mod-chat-target]");
      const button=mount.querySelector("[data-mod-chat-send]");
      const message=input.value.trim();if(!message)return;
      const channels=state.channels.filter(channel=>target.value==="both"||channel.platform===target.value);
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
        state.channels=(data.channels||[]).filter(channel=>channel.platform==="twitch"||channel.platform==="youtube");await refreshWorkspacePanels();renderWorkspacePanels();
        channelSelect.replaceChildren();
        for(const channel of state.channels){const option=document.createElement("option");option.value=channel.id;option.textContent=(channel.platform==="twitch"?"Twitch • ":"YouTube • ")+(channel.custom_name||channel.display_name||channel.login);channelSelect.appendChild(option);}
        for(const mount of state.mounts){const target=mount.querySelector("[data-mod-chat-target]");if(target){const hasTwitch=state.channels.some(channel=>channel.platform==="twitch"),hasYouTube=state.channels.some(channel=>channel.platform==="youtube");target.replaceChildren();for(const [value,label] of [["both","Twitch + YouTube"],["twitch","Somente Twitch"],["youtube","Somente YouTube"]]){if(value==="both"||(value==="twitch"&&hasTwitch)||(value==="youtube"&&hasYouTube)){const option=document.createElement("option");option.value=value;option.textContent=label;target.appendChild(option);}}target.value=hasTwitch&&hasYouTube?"both":hasTwitch?"twitch":"youtube";}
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
        ? '<div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap"><strong>CHAT UNIFICADO • MOD CENTER</strong><div style="display:flex;gap:6px"><button type="button" class="secondary" data-mod-chat-configure>Canais</button><button type="button" class="secondary" data-mod-chat-refresh>↻ Atualizar</button></div></div><div data-mod-chat-status class="small" aria-live="polite">Conectando ao MOD CENTER…</div><div data-mod-chat-list style="flex:1;min-height:0;overflow:auto;background:rgba(0,0,0,.16);border-radius:10px;padding:6px"></div>'
        : '<div style="display:flex;justify-content:space-between;align-items:center;gap:8px"><strong>CHAT UNIFICADO • MOD CENTER</strong><button type="button" class="secondary" data-mod-chat-pause aria-pressed="false">Ⅱ Pausar</button><button type="button" class="secondary" data-mod-chat-refresh>↻</button></div><div data-mod-chat-status class="small" aria-live="polite">Conectando ao MOD CENTER…</div><label class="small">ENVIAR PARA<select data-mod-chat-target style="width:100%;margin-top:5px"><option value="both">Twitch + YouTube</option></select></label><div data-mod-chat-list style="flex:1;min-height:0;max-height:58vh;overflow:auto;background:rgba(0,0,0,.16);border-radius:10px;padding:6px"></div><form data-mod-chat-form style="display:flex;gap:7px"><input data-mod-chat-input maxlength="500" placeholder="Escreva no chat…" style="min-width:0;flex:1"><button data-mod-chat-send type="submit">Enviar</button></form>';
      chatPane.appendChild(mount);state.mounts.push(mount);
      if(!readOnly){
        mount.querySelector("[data-mod-chat-form]").addEventListener("submit",sendMessage);
        mount.querySelector("[data-mod-chat-pause]").addEventListener("click",()=>setPaused(!state.paused));
        const targetSelect=mount.querySelector("[data-mod-chat-target]"),messageInput=mount.querySelector("[data-mod-chat-input]");
        targetSelect.addEventListener("change",()=>{messageInput.maxLength=targetSelect.value==="twitch"?500:200;});
        messageInput.maxLength=targetSelect.value==="twitch"?500:200;
      }
      mount.querySelector("[data-mod-chat-refresh]").addEventListener("click",()=>{void loadHistory().catch(error=>setChatStatus(error.message));});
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
    return { page, mountChat, mountPreview, chatHost, load:loadChannels, stop:disconnect, setPaused, getChannels:()=>state.channels.slice(), setDeckChannels(ids){try{localStorage.setItem("bobLostDeckChatChannelIds",JSON.stringify((ids||[]).map(String)));}catch{}renderMessages();} };
  }

  global.BobLostStudioModCenter = { createWorkspace };
})(window);
