(function installBobLostStudioModCenter(global) {
  "use strict";

  function createWorkspace(makePage) {
    const page = makePage("modcenter", "MOD CENTER", "Chat unificado, canais e prévia da transmissão conectados ao MOD CENTER.");
    const panel = document.createElement("section");
    panel.className = "panel";
    panel.innerHTML = '<div class="row" style="justify-content:space-between;align-items:center;gap:10px;flex-wrap:wrap"><div><h2>PRÉVIA DA TRANSMISSÃO</h2><p class="small" id="modCenterLiveStatus">Carregando canais…</p></div><button type="button" class="secondary" id="modCenterRefresh">Atualizar</button></div><label class="small" for="modCenterChannel">CANAL ATIVO</label><select id="modCenterChannel" style="width:100%;margin:8px 0 12px"></select><div id="modCenterPlayer" style="width:100%;aspect-ratio:16/9;background:#050b0d;border-radius:12px;overflow:hidden;display:grid;place-items:center;color:#91a2aa">Aguardando canal conectado</div>';
    page.appendChild(panel);

    const channelSelect = panel.querySelector("#modCenterChannel");
    const status = panel.querySelector("#modCenterLiveStatus");
    const player = panel.querySelector("#modCenterPlayer");
    const refreshButton = panel.querySelector("#modCenterRefresh");
    const state = { channels: [], selected: "", messages: [], socket: null, queue: [], persistTimer: 0, pollTimer: 0, liveTimer: 0, pageToken: "", mounted: null, connected: false, live: null, busy: false };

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
    function selectedChannel() { return state.channels.find(channel => channel.id === state.selected) || null; }
    function setStatus(message) {
      status.textContent = message;
      const target = state.mounted && state.mounted.querySelector("[data-mod-chat-status]");
      if (target) target.textContent = message;
    }
    function stopRealtime() {
      if (state.socket) { try { state.socket.close(); } catch {} state.socket = null; }
      if (state.persistTimer) { clearInterval(state.persistTimer); state.persistTimer = 0; }
      if (state.pollTimer) { clearTimeout(state.pollTimer); state.pollTimer = 0; }
      if (state.liveTimer) { clearInterval(state.liveTimer); state.liveTimer = 0; }
      const previousChannel = selectedChannel();
      if (state.queue.length && previousChannel && previousChannel.platform === "twitch") {
        const batch = state.queue.splice(0, 100);
        void api("/api/mod-center/chat/ingest", { method: "POST", body: JSON.stringify({ channelId: previousChannel.id, messages: batch }) }).catch(() => {});
      }
      state.queue = []; state.pageToken = ""; state.connected = false;
    }
    function renderMessages() {
      const list = state.mounted && state.mounted.querySelector("[data-mod-chat-list]");
      if (!list) return;
      list.replaceChildren();
      if (!state.messages.length) {
        const empty = document.createElement("p"); empty.className = "small"; empty.textContent = "Aguardando mensagens do canal…"; list.appendChild(empty); return;
      }
      for (const message of state.messages.slice(-250)) {
        const item = document.createElement("article");
        item.style.cssText = "display:grid;grid-template-columns:minmax(0,1fr) auto;gap:8px;padding:9px 10px;border-bottom:1px solid rgba(145,162,170,.14);font-size:13px";
        const body = document.createElement("div");
        const author = document.createElement("strong"); author.textContent = message.author_name || "Usuário";
        const content = document.createElement("p"); content.style.cssText = "margin:3px 0 0;white-space:pre-wrap;overflow-wrap:anywhere"; content.textContent = message.content || "";
        body.append(author, content);
        const remove = document.createElement("button"); remove.type = "button"; remove.className = "secondary"; remove.textContent = "Excluir"; remove.title = "Excluir mensagem na plataforma"; remove.style.cssText = "padding:4px 7px;align-self:start";
        remove.addEventListener("click", () => removeMessage(message));
        item.append(body, remove); list.appendChild(item);
      }
      list.scrollTop = list.scrollHeight;
    }
    async function loadHistory() {
      const channel = selectedChannel(); if (!channel) return;
      const data = await api("/api/mod-center/chat/messages?"+new URLSearchParams({channelId:channel.id,limit:"100"}));
      if (selectedChannel()?.id !== channel.id) return;
      state.messages = (data.messages || []).slice().reverse();
      renderMessages();
    }
    async function refreshLive() {
      const channel = selectedChannel(); if (!channel) return;
      try {
        const data = await api("/api/mod-center/live?"+new URLSearchParams({channelId:channel.id}));
        if (selectedChannel()?.id !== channel.id) return;
        state.live = data;
        if (data.status === "live") {
          setStatus("AO VIVO • " + (data.title || channel.display_name));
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
          setStatus(channel.display_name+" • Offline");
          player.textContent = "Este canal não está ao vivo no momento.";
        }
      } catch (error) { if (selectedChannel()?.id !== channel.id) return; setStatus(error.message); player.textContent = "Não foi possível carregar a prévia."; }
    }
    function parseTwitch(line) {
      const match = line.match(/^@([^ ]+) :([^! ]+)(?:![^ ]+)? PRIVMSG #[a-z0-9_]+ :(.*)$/i);
      if (!match) return null;
      const tags = {};
      for (const pair of match[1].split(";")) { const i=pair.indexOf("="); if(i>0)tags[pair.slice(0,i)]=pair.slice(i+1).replace(/\\s/g," ").replace(/\\:/g,";").replace(/\\r/g,"\r").replace(/\\n/g,"\n"); }
      if (!tags.id || !tags["tmi-sent-ts"]) return null;
      const stamp = Number(tags["tmi-sent-ts"]);
      if (!Number.isFinite(stamp)) return null;
      return { id:tags.id, author:tags["display-name"] || tags.login || match[2], content:match[3], time:new Date(stamp).toISOString(), kind:"chat" };
    }
    function connectTwitch(channel) {
      const login = String(channel.login || "").toLowerCase();
      if (!login) { setStatus("O canal Twitch não possui um login válido."); return; }
      const socket = new WebSocket("wss://irc-ws.chat.twitch.tv:443"); state.socket = socket;
      socket.onopen = () => { socket.send("CAP REQ :twitch.tv/tags twitch.tv/commands"); socket.send("NICK justinfan"+(100000+Math.floor(Math.random()*899999))); socket.send("JOIN #"+login); setStatus("Conectando ao chat Twitch…"); };
      socket.onmessage = event => {
        for (const line of String(event.data).split("\r\n")) {
          if (line.startsWith("PING")) { socket.send(line.replace("PING","PONG")); continue; }
          if (line.includes(" 001 ") || line.includes(" ROOMSTATE ") || line.includes(" JOIN ")) setStatus("Chat Twitch conectado.");
          const message = parseTwitch(line); if (!message) continue;
          state.queue.push(message);
          state.messages.push({provider_message_id:message.id,author_name:message.author,content:message.content,received_at:message.time});
          if (state.messages.length>500) state.messages.splice(0,state.messages.length-500);
          renderMessages();
        }
      };
      socket.onerror = () => { if (state.socket===socket) setStatus("Falha na conexão com o chat Twitch."); };
      socket.onclose = () => { if (state.socket===socket) setStatus("Chat Twitch desconectado."); };
      state.persistTimer = setInterval(async () => {
        if (!state.queue.length) return;
        const batch = state.queue.splice(0,100);
        try { await api("/api/mod-center/chat/ingest",{method:"POST",body:JSON.stringify({channelId:channel.id,messages:batch})}); }
        catch (error) { state.queue.unshift(...batch); setStatus("Mensagens não registradas no MOD CENTER: "+error.message); }
      },3000);
    }
    async function pollYouTube(channel) {
      if (selectedChannel()?.id !== channel.id) return;
      try {
        const query = new URLSearchParams({channelId:channel.id});
        if (state.pageToken) query.set("pageToken",state.pageToken);
        const data = await api("/api/mod-center/chat/poll?"+query.toString());
        if (selectedChannel()?.id !== channel.id) return;
        state.pageToken = data.nextPageToken || "";
        if (data.messages && data.messages.length) {
          const byId = new Map(state.messages.map(message=>[message.provider_message_id,message]));
          for (const message of data.messages) byId.set(message.id,{provider_message_id:message.id,author_name:message.author,content:message.content,received_at:message.time});
          state.messages = Array.from(byId.values()).sort((a,b)=>a.received_at.localeCompare(b.received_at)).slice(-500);
          renderMessages();
        }
        setStatus(data.live ? "YouTube conectado • mensagens ao vivo" : "YouTube sem transmissão ativa");
        state.pollTimer = setTimeout(()=>pollYouTube(channel),Math.max(3000,data.pollingIntervalMillis||5000));
      } catch (error) { if (selectedChannel()?.id !== channel.id) return; setStatus("Falha no chat YouTube: "+error.message); state.pollTimer=setTimeout(()=>pollYouTube(channel),10000); }
    }
    async function removeMessage(message) {
      const channel = selectedChannel(); if (!channel || !confirm("Excluir esta mensagem na plataforma?")) return;
      try { await api("/api/mod-center/chat/delete",{method:"POST",body:JSON.stringify({channelId:channel.id,messageId:message.provider_message_id})});state.messages=state.messages.filter(item=>item.provider_message_id!==message.provider_message_id);renderMessages(); }
      catch(error){setStatus(error.message);}
    }
    async function sendMessage(event) {
      event.preventDefault();const channel=selectedChannel();const input=state.mounted.querySelector("[data-mod-chat-input]");const button=state.mounted.querySelector("[data-mod-chat-send]");const message=input.value.trim();if(!channel||!message)return;
      button.disabled=true;try{await api("/api/mod-center/chat/send",{method:"POST",body:JSON.stringify({channelId:channel.id,message})});input.value="";setStatus("Mensagem enviada.");}catch(error){setStatus("Falha ao enviar: "+error.message);}finally{button.disabled=false;}
    }
    async function selectChannel(id) {
      stopRealtime();state.selected=id;state.messages=[];state.live=null;const channel=selectedChannel();
      if (!channel) return;
      channelSelect.value=id;
      try { await loadHistory(); } catch (error) { setStatus("Falha ao carregar o histórico: "+error.message); }
      await refreshLive();
      if (selectedChannel()?.id !== channel.id) return;
      if (channel.platform==="twitch") connectTwitch(channel); else pollYouTube(channel);
      state.liveTimer = setInterval(()=>{ if(selectedChannel()?.id===channel.id) void refreshLive(); },30000);
    }
    async function loadChannels() {
      try {
        const data=await api("/api/mod-center/channels");
        state.channels=(data.channels||[]).filter(channel=>channel.platform==="twitch"||channel.platform==="youtube");
        channelSelect.replaceChildren();
        for(const channel of state.channels){const option=document.createElement("option");option.value=channel.id;option.textContent=(channel.platform==="twitch"?"Twitch • ":"YouTube • ")+(channel.custom_name||channel.display_name||channel.login);channelSelect.appendChild(option);}
        if(!state.channels.length){setStatus("Nenhum canal configurado no MOD CENTER.");player.textContent="Adicione seus canais no MOD CENTER.";return true;}
        const previous=state.selected;await selectChannel(state.channels.some(channel=>channel.id===previous)?previous:state.channels[0].id);return true;
      }catch(error){setStatus("Conexão indisponível: "+error.message);player.textContent="Conecte o MOD CENTER na aba Conexões.";return false;}
    }
    channelSelect.addEventListener("change",()=>selectChannel(channelSelect.value));
    refreshButton.addEventListener("click",()=>{void loadChannels();});
    function mountChat(chatPane) {
      const oldControls=chatPane.querySelector(".studio-chat-toolbar");if(oldControls)oldControls.remove();
      const oldHint=chatPane.querySelector(".studio-chat-hint");if(oldHint)oldHint.remove();
      const oldFrame=chatPane.querySelector("#streamlabsChatFrame");if(oldFrame){oldFrame.src="about:blank";oldFrame.style.setProperty("display","none","important");}
      const mount=document.createElement("section");mount.className="studio-mod-chat";mount.style.cssText="display:flex;flex-direction:column;gap:9px;min-height:420px;height:100%";
      mount.innerHTML='<div style="display:flex;justify-content:space-between;align-items:center;gap:8px"><strong>CHAT UNIFICADO • MOD CENTER</strong><button type="button" class="secondary" data-mod-chat-refresh>↻</button></div><div data-mod-chat-status class="small" aria-live="polite">Conectando ao MOD CENTER…</div><div data-mod-chat-list style="flex:1;min-height:260px;max-height:58vh;overflow:auto;background:rgba(0,0,0,.16);border-radius:10px;padding:6px"></div><form data-mod-chat-form style="display:flex;gap:7px"><input data-mod-chat-input maxlength="500" placeholder="Escreva no chat…" style="min-width:0;flex:1"><button data-mod-chat-send type="submit">Enviar</button></form>';
      chatPane.appendChild(mount);state.mounted=mount;
      mount.querySelector("[data-mod-chat-form]").addEventListener("submit",sendMessage);
      mount.querySelector("[data-mod-chat-refresh]").addEventListener("click",()=>{void loadHistory().catch(error=>setStatus(error.message));});
      renderMessages();
    }
    window.addEventListener("beforeunload",stopRealtime);
    return { page, mountChat, load:loadChannels, stop:stopRealtime };
  }

  global.BobLostStudioModCenter = { createWorkspace };
})(window);
