(function extendBobLostModCenter(global){
 "use strict";
 const original=global.BobLostStudioModCenter&&global.BobLostStudioModCenter.createWorkspace;
 if(typeof original!=="function")return;
 global.BobLostStudioModCenter.createWorkspace=function(makePage){
  const workspace=original(makePage),page=workspace.page,shell=page.querySelector(".modcenter-module");
  if(!shell)return workspace;
  const nav=shell.querySelector(".module-sidebar-nav"),main=shell.querySelector(".module-main");
  const titles={
   channels:["Canais","Cadastre, organize, favorite e gerencie seus canais."],
   events:["Eventos","Histórico de conexões, mensagens e moderação."],
   moderation:["Moderação","Preferências e sinais para acompanhar o chat."],
   settings:["Configurações","Perfil e preferências do workspace."],
   connections:["Conexões","Estado das autorizações Twitch e YouTube."],
   about:["Sobre","Informações e recursos do MOD CENTER."]
  };
  const views={};
  Object.keys(titles).forEach(function(id){
   const button=document.createElement("button");button.type="button";button.className="module-side-link";button.dataset.modView=id;
   const icon=document.createElement("span");icon.textContent=({channels:"◉",events:"◷",moderation:"⚑",settings:"⚙",connections:"⌁",about:"ⓘ"})[id];
   const label=document.createElement("span");label.textContent=titles[id][0];button.append(icon,label);nav.appendChild(button);
   const panel=document.createElement("section");panel.className="module-view hidden";panel.dataset.modPanel=id;
   const heading=document.createElement("div");heading.className="module-section-heading";
   const wrap=document.createElement("div"),kicker=document.createElement("span"),title=document.createElement("h3"),desc=document.createElement("p");
   kicker.className="module-kicker";kicker.textContent="MOD CENTER / "+id.toUpperCase();title.textContent=titles[id][0];desc.textContent=titles[id][1];
   wrap.append(kicker,title,desc);heading.appendChild(wrap);panel.appendChild(heading);
   const host=document.createElement("div");host.dataset.modManagementHost=id;panel.appendChild(host);main.appendChild(panel);views[id]=panel;
  });
  const titleEl=shell.querySelector("#modCenterModuleTitle"),descEl=shell.querySelector("#modCenterModuleDescription");
  function activate(id){
   shell.querySelectorAll("[data-mod-panel]").forEach(function(el){el.classList.toggle("hidden",el.dataset.modPanel!==id);});
   shell.querySelectorAll("[data-mod-view]").forEach(function(el){el.classList.toggle("active",el.dataset.modView===id);});
   if(titleEl)titleEl.textContent=(titles[id]||({live:["Prévia ao vivo","Acompanhe a transmissão e selecione o canal monitorado."],chat:["Chat unificado","Leia, envie e gerencie mensagens dos canais conectados."]})[id])[0];
   if(descEl)descEl.textContent=(titles[id]||({live:["Prévia ao vivo","Acompanhe a transmissão e selecione o canal monitorado."],chat:["Chat unificado","Leia, envie e gerencie mensagens dos canais conectados."]})[id])[1];
  }
  nav.addEventListener("click",function(event){const button=event.target.closest("[data-mod-view]");if(button&&titles[button.dataset.modView]){event.preventDefault();activate(button.dataset.modView);void loadManagement();}});
  async function api(path,options){
   const response=await fetch(path,Object.assign({credentials:"same-origin",cache:"no-store",headers:{"Content-Type":"application/json"}},options||{}));
   const data=await response.json().catch(function(){return {};});
   if(!response.ok)throw new Error(data.message||data.error||"Falha ao acessar o MOD CENTER.");
   return data;
  }
  function post(path,body){return api(path,{method:"POST",body:JSON.stringify(body)});}
  let data=null,channels=[],chatObservers=[],credentials=null;
  function panel(id){return shell.querySelector('[data-mod-management-host="'+id+'"]');}
  function message(host,text){const p=document.createElement("p");p.className="small";p.textContent=text;host.appendChild(p);}
  function button(text,fn){const b=document.createElement("button");b.type="button";b.className="secondary";b.textContent=text;b.addEventListener("click",fn);return b;}
  function card(){const el=document.createElement("section");el.className="panel";el.style.marginBottom="10px";return el;}
  async function reloadChannels(){const result=await api("/api/mod-center/channels");channels=result.channels||[];renderChannels();return channels;}
  function renderChannels(){
   const host=panel("channels");if(!host)return;host.replaceChildren();
   const form=card();form.style.display="grid";form.style.gridTemplateColumns="repeat(auto-fit,minmax(145px,1fr))";form.style.gap="9px";
   form.innerHTML='<label class="small">PLATAFORMA<select name="platform" style="display:block;width:100%;margin-top:5px"><option value="twitch">Twitch</option><option value="youtube">YouTube</option></select></label><label class="small">NOME DO CANAL OU LINK<input name="input" required maxlength="500" placeholder="Nome, @handle ou URL do canal" style="display:block;width:100%;margin-top:5px"></label><label class="small">NOME PERSONALIZADO<input name="custom_name" maxlength="80" placeholder="Opcional" style="display:block;width:100%;margin-top:5px"></label><button type="submit">＋ Adicionar canal</button>';
   form.addEventListener("submit",async function(event){event.preventDefault();const values=new FormData(form),submit=form.querySelector("button");submit.disabled=true;try{await post("/api/mod-center/channels/add",{platform:values.get("platform"),input:values.get("input"),custom_name:values.get("custom_name")||""});await reloadChannels();await loadWorkspaceData();if(workspace.load)await workspace.load();}catch(error){message(host,error.message);}finally{submit.disabled=false;}});
   host.appendChild(form);
   const toolbar=document.createElement("div");toolbar.style.cssText="display:grid;grid-template-columns:minmax(0,1fr) auto;gap:8px;margin:10px 0";
   const search=document.createElement("input");search.type="search";search.placeholder="Pesquisar canais…";search.setAttribute("aria-label","Pesquisar canais");
   const filter=document.createElement("select");filter.setAttribute("aria-label","Filtrar canais");filter.innerHTML='<option value="all">Todos</option><option value="favorites">Favoritos</option><option value="twitch">Twitch</option><option value="youtube">YouTube</option>';
   toolbar.append(search,filter);host.appendChild(toolbar);
   const recent=channels.filter(function(channel){return channel.last_accessed_at;}).sort(function(a,b){return String(b.last_accessed_at).localeCompare(String(a.last_accessed_at));}).slice(0,5);
   if(recent.length){const recentBox=card(),recentTitle=document.createElement("strong"),recentItems=document.createElement("div");recentTitle.textContent="CANAIS RECENTES";recentItems.style.cssText="display:flex;flex-wrap:wrap;gap:6px;margin-top:8px";recent.forEach(function(channel){const b=button(channel.custom_name||channel.display_name||channel.login,function(){const select=shell.querySelector("#modCenterChannel");if(select){select.value=channel.id;select.dispatchEvent(new Event("change",{bubbles:true}));activate("live");}});recentItems.appendChild(b);});recentBox.append(recentTitle,recentItems);host.appendChild(recentBox);}
   const list=document.createElement("div");host.appendChild(list);
   function draw(){
    list.replaceChildren();
    const visible=channels.filter(function(channel){const matches=filter.value==="all"||(filter.value==="favorites"&&channel.favorite)||(channel.platform===filter.value);return matches&&(String(channel.custom_name||"")+" "+String(channel.display_name||"")+" "+String(channel.login||"")).toLowerCase().includes(search.value.toLowerCase());});
    if(!visible.length){message(list,channels.length?"Nenhum canal encontrado com esses filtros.":"Nenhum canal cadastrado. Adicione um canal acima.");return;}
    visible.forEach(function(channel){
     const index=channels.findIndex(function(c){return c.id===channel.id;});
     const row=card();row.style.display="grid";row.style.gridTemplateColumns="minmax(0,1fr) auto";row.style.alignItems="center";row.style.gap="8px";
     const info=document.createElement("div"),name=document.createElement("strong"),meta=document.createElement("p"),last=document.createElement("p");name.textContent=(channel.favorite?"★ ":"")+(channel.custom_name||channel.display_name||channel.login);meta.className="small";meta.textContent=(channel.platform==="twitch"?"TWITCH":"YOUTUBE")+" · "+(channel.login||channel.display_name);last.className="small";last.textContent=channel.last_accessed_at?"Último acesso: "+new Date(channel.last_accessed_at).toLocaleString("pt-BR"):"Ainda não selecionado";info.append(name,meta,last);
     const actions=document.createElement("div");actions.style.display="flex";actions.style.flexWrap="wrap";actions.style.gap="4px";
     const addAction=function(label,fn){actions.appendChild(button(label,fn));};
     addAction(channel.favorite?"★":"☆",async function(){try{await post("/api/mod-center/channels/update",{id:channel.id,favorite:!channel.favorite});await reloadChannels();}catch(error){message(host,error.message);}});
     addAction("↑",async function(){if(index===0)return;const ids=channels.map(function(c){return c.id;});[ids[index-1],ids[index]]=[ids[index],ids[index-1]];try{await post("/api/mod-center/channels/reorder",{ids:ids});await reloadChannels();}catch(error){message(host,error.message);}});
     addAction("↓",async function(){if(index===channels.length-1)return;const ids=channels.map(function(c){return c.id;});[ids[index+1],ids[index]]=[ids[index],ids[index+1]];try{await post("/api/mod-center/channels/reorder",{ids:ids});await reloadChannels();}catch(error){message(host,error.message);}});
     addAction("Editar",async function(){const value=prompt("Nome personalizado do canal:",channel.custom_name||"");if(value===null)return;try{await post("/api/mod-center/channels/update",{id:channel.id,custom_name:value});await reloadChannels();}catch(error){message(host,error.message);}});
     addAction("Remover",async function(){if(!confirm("Remover este canal da sua lista? A conexão da plataforma será preservada."))return;try{await post("/api/mod-center/channels/remove",{id:channel.id});await reloadChannels();if(workspace.load)await workspace.load();}catch(error){message(host,error.message);}});
     addAction("Status",async function(){try{const result=await api("/api/mod-center/live?"+new URLSearchParams({channelId:channel.id}));last.textContent=(result.status==="live"?"AO VIVO":"OFFLINE")+(result.title?" · "+result.title:"");}catch(error){last.textContent=error.message;}});
     addAction("Prévia",async function(){try{await post("/api/mod-center/channels/update",{id:channel.id,visit:true});const select=shell.querySelector("#modCenterChannel");if(select){select.value=channel.id;select.dispatchEvent(new Event("change",{bubbles:true}));activate("live");}await reloadChannels();}catch(error){message(host,error.message);}});
     row.append(info,actions);list.appendChild(row);
    });
   }
   search.addEventListener("input",draw);filter.addEventListener("change",draw);draw();
  }
  function renderEvents(){
   const host=panel("events");if(!host)return;host.replaceChildren();const events=data&&data.events||[];
   const filters=document.createElement("div");filters.className="segment";const list=document.createElement("div");let filter="all";
   function draw(){list.replaceChildren();const rows=events.filter(function(item){return filter==="all"||item.platform===filter;});if(!rows.length){message(list,"Nenhum evento registrado.");return;}rows.forEach(function(item){const row=card();const line=document.createElement("div"),time=document.createElement("time");line.textContent=(item.platform?item.platform.toUpperCase()+" · ":"")+item.description;time.className="small";time.textContent=new Date(item.created_at).toLocaleString("pt-BR");row.append(line,time);list.appendChild(row);});}
   [["all","Todos"],["twitch","Twitch"],["youtube","YouTube"]].forEach(function(pair){const b=button(pair[1],function(){filter=pair[0];draw();});filters.appendChild(b);});host.append(filters,list);draw();
  }
  function renderModeration(){
   const host=panel("moderation");if(!host)return;host.replaceChildren();const prefs=data&&data.preferences||{};
   const form=card();form.innerHTML='<label style="display:flex;gap:10px;align-items:center;margin:12px 0"><input type="checkbox" name="highlight_links"> Destacar mensagens com links</label><label style="display:flex;gap:10px;align-items:center;margin:12px 0"><input type="checkbox" name="highlight_caps"> Destacar excesso de maiúsculas</label><label style="display:flex;gap:10px;align-items:center;margin:12px 0"><input type="checkbox" name="notifications"> Avisos de conexão</label><button type="submit">Salvar preferências</button>';
   ["highlight_links","highlight_caps","notifications"].forEach(function(key){form.elements[key].checked=Boolean(prefs[key]);});
   form.addEventListener("submit",async function(event){event.preventDefault();const body={};["highlight_links","highlight_caps","notifications"].forEach(function(key){body[key]=form.elements[key].checked;});try{await post("/api/mod-center/preferences",body);await loadWorkspaceData();message(host,"Preferências salvas.");}catch(error){message(host,error.message);}});
   host.appendChild(form);
  }
  function renderSettings(){
   const host=panel("settings");if(!host)return;host.replaceChildren();const form=card(),label=document.createElement("label"),input=document.createElement("input"),save=document.createElement("button");
   label.className="small";label.textContent="NOME DE EXIBIÇÃO";input.name="display_name";input.required=true;input.maxLength=80;input.value=data&&data.profile&&data.profile.display_name||"";input.style.display="block";input.style.width="100%";input.style.margin="8px 0 12px";save.type="submit";save.textContent="Salvar perfil";form.append(label,input,save);
   form.addEventListener("submit",async function(event){event.preventDefault();try{await post("/api/mod-center/profile",{display_name:input.value});await loadWorkspaceData();message(host,"Perfil atualizado.");}catch(error){message(host,error.message);}});host.appendChild(form);
   if(data&&data.isAdmin){
    const admin=card(),heading=document.createElement("h3"),note=document.createElement("p");heading.textContent="Credenciais de API · Administrador";note.className="small";note.textContent="Os segredos permanecem protegidos no ambiente Lovable. O Studio consulta apenas o estado de configuração e o Client ID público.";admin.append(heading,note);
    if(credentials&&!credentials.error){
     const tw=document.createElement("p"),yt=document.createElement("p");tw.className=yt.className="small";tw.textContent="Twitch: "+(credentials.twitchConfigured?"Configurada":"Não configurada");yt.textContent="YouTube: "+(credentials.youtubeConfigured?"Configurada":"Não configurada");admin.append(tw,yt);
     if(credentials.youtubeClientId){const id=document.createElement("p");id.className="small";id.textContent="YouTube Client ID: "+credentials.youtubeClientId;admin.appendChild(id);}
     [["Twitch Redirect URI",credentials.twitchRedirect],["YouTube Redirect URI",credentials.youtubeRedirect]].forEach(function(pair){const uri=document.createElement("p");uri.className="small";uri.style.overflowWrap="anywhere";uri.textContent=pair[0]+": "+pair[1];admin.appendChild(uri);const copy=button("Copiar "+pair[0],function(){if(navigator.clipboard&&pair[1])navigator.clipboard.writeText(pair[1]).then(()=>message(admin,"Redirect URI copiado."),()=>message(admin,"Não foi possível copiar o endereço."));});admin.appendChild(copy);});
    }else message(admin,credentials&&credentials.error?credentials.error:"Não foi possível consultar o estado das credenciais.");
    host.appendChild(admin);
   }
  }
  function renderConnections(){
   const host=panel("connections");if(!host)return;host.replaceChildren();const cards=document.createElement("div");cards.style.display="grid";cards.style.gridTemplateColumns="repeat(auto-fit,minmax(190px,1fr))";cards.style.gap="10px";
   const twitch=(data&&data.connections||[]).find(function(item){return item.platform==="twitch";});
   const twitchCard=card(),twitchName=document.createElement("h3"),twitchStatus=document.createElement("p");twitchName.textContent="Twitch";twitchStatus.className="small";twitchStatus.textContent=twitch&&twitch.status==="connected"?"Conectada · "+(twitch.account_name||"Conta autorizada"):"Não conectada";twitchCard.append(twitchName,twitchStatus);cards.appendChild(twitchCard);
    const twitchConnect=button("Conectar Twitch",function(){const popup=window.open("about:blank","bobLostTwitchOAuth","popup,width=560,height=720");if(!popup){message(twitchCard,"Permita pop-ups para concluir a autorização.");return;}twitchConnect.disabled=true;twitchConnect.textContent="Abrindo autorização…";const onMessage=function(event){if(event.origin!==window.location.origin||event.source!==popup||!event.data||event.data.connectorId!=="twitch")return;if(event.data.type==="modOAuthComplete"){window.removeEventListener("message",onMessage);twitchStatus.textContent="Conectada · "+(event.data.message||"Conta autorizada");twitchConnect.textContent="Conectado";twitchConnect.disabled=true;message(twitchCard,event.data.message||"Twitch autorizada.");}else if(event.data.type==="modOAuthFailed"){window.removeEventListener("message",onMessage);twitchConnect.disabled=false;twitchConnect.textContent="Tentar novamente";message(twitchCard,event.data.message||"Falha na autorização.");}};window.addEventListener("message",onMessage);post("/api/public/oauth/twitch/start",{}).then(function(result){popup.location.href=result.authorizationUrl;}).catch(function(error){window.removeEventListener("message",onMessage);popup.close();twitchConnect.disabled=false;twitchConnect.textContent="Conectar Twitch";message(twitchCard,error.message);});});twitchConnect.style.marginTop="8px";twitchCard.appendChild(twitchConnect);api("/api/twitch/connection").then(function(result){if(result.connected){twitchStatus.textContent="Conectada · "+(result.accountName||result.login||"Conta autorizada");twitchConnect.textContent="Conectado";twitchConnect.disabled=true;}else{twitchStatus.textContent="Não conectada";}}).catch(function(){twitchStatus.textContent="Não foi possível verificar agora.";});

   const youtubeCard=card(),youtubeName=document.createElement("h3"),youtubeStatus=document.createElement("p");youtubeName.textContent="YouTube";youtubeStatus.className="small";youtubeStatus.textContent="Verificando conexão…";youtubeCard.append(youtubeName,youtubeStatus);
   const connect=button("Conectar YouTube",function(){
    const popup=window.open("about:blank","bobLostYouTubeOAuth","popup,width=560,height=720");
    if(!popup){message(youtubeCard,"Permita pop-ups para concluir a autorização.");return;}
    connect.disabled=true;connect.textContent="Abrindo autorização…";
    const onMessage=function(event){
     if(event.origin!==window.location.origin||event.source!==popup||!event.data||event.data.connectorId!=="youtube")return;
     if(event.data.type==="modOAuthComplete"){window.removeEventListener("message",onMessage);youtubeStatus.textContent="Conectada · autorização salva no Studio";connect.textContent="Conectado";connect.disabled=true;message(youtubeCard,event.data.message||"YouTube autorizado.");}
     else if(event.data.type==="modOAuthFailed"){window.removeEventListener("message",onMessage);connect.disabled=false;connect.textContent="Tentar novamente";message(youtubeCard,event.data.message||"Falha na autorização.");}
    };
    window.addEventListener("message",onMessage);
    post("/api/public/oauth/youtube/start",{}).then(function(result){popup.location.href=result.authorizationUrl;}).catch(function(error){window.removeEventListener("message",onMessage);popup.close();connect.disabled=false;connect.textContent="Conectar YouTube";message(youtubeCard,error.message);});
   });
   connect.style.marginTop="8px";youtubeCard.appendChild(connect);cards.appendChild(youtubeCard);
   const note=document.createElement("p");note.className="small";note.style.marginTop="12px";note.textContent="A autorização do YouTube acontece em uma janela do Google e retorna automaticamente para o Bob Lost Studio. Os tokens ficam criptografados no armazenamento da conta.";
   host.append(cards,note);
   api("/api/youtube/connection").then(function(result){if(result.connected){youtubeStatus.textContent="Conectada · "+(result.channelName||"Canal autorizado");connect.textContent="Conectado";connect.disabled=true;}else{youtubeStatus.textContent="Não conectada";}}).catch(function(){youtubeStatus.textContent="Não foi possível verificar agora.";});
  }
  function renderAbout(){const host=panel("about");if(!host)return;host.replaceChildren();const item=card();const title=document.createElement("h3"),text=document.createElement("p");title.textContent="MOD CENTER · Community Control";text.className="small";text.textContent="Central privada de gerenciamento e moderação para Twitch e YouTube. Os canais, mensagens, eventos e preferências continuam no workspace original, com isolamento por usuário.";item.append(title,text);host.appendChild(item);}
  function renderWorkspace(){renderEvents();renderModeration();renderSettings();renderConnections();renderAbout();}
  async function loadWorkspaceData(){try{data=await api("/api/mod-center/workspace");credentials=null;if(data.isAdmin){try{credentials=await api("/api/mod-center/credentials");}catch(error){credentials={error:error.message};}}renderWorkspace();return data;}catch(error){Object.keys(titles).forEach(function(id){const host=panel(id);if(host){host.replaceChildren();message(host,error.message);}});return null;}}
  async function loadManagement(){await Promise.allSettled([reloadChannels(),loadWorkspaceData()]);return Boolean(data);}
  const baseMount=workspace.mountChat;
  workspace.mountChat=function(chatPane,options={}){
   const mount=baseMount(chatPane,options),list=mount&&mount.querySelector("[data-mod-chat-list]");
   if(!mount||!list||options.readOnly||mount.dataset.modEnhancements==="ready")return mount;
   mount.dataset.modEnhancements="ready";
   const toolbar=document.createElement("div");toolbar.style.cssText="display:grid;grid-template-columns:minmax(0,1fr) auto;gap:7px;align-items:center";
   const search=document.createElement("input");search.type="search";search.placeholder="Buscar mensagens…";search.setAttribute("aria-label","Buscar mensagens do MOD CENTER");search.style.minWidth="0";
   const filter=document.createElement("select");filter.setAttribute("aria-label","Filtrar mensagens");filter.innerHTML='<option value="all">Todas</option><option value="twitch">Twitch</option><option value="youtube">YouTube</option><option value="relevant">Relevantes</option>';
   toolbar.append(search,filter);mount.insertBefore(toolbar,list);
   function apply(){
    const prefs=data&&data.preferences||{highlight_links:true,highlight_caps:true};
    Array.from(list.children).forEach(function(item){
     const text=item.textContent||"",platform=text.indexOf("TWITCH")>=0?"twitch":text.indexOf("YOUTUBE")>=0?"youtube":"";
     const relevant=(prefs.highlight_links&&(text.includes("http://")||text.includes("https://")))||(prefs.highlight_caps&&text.length>15&&text===text.toUpperCase()&&/[A-ZÀ-Ü]/.test(text));
     const visible=(filter.value==="all"||(filter.value==="relevant"?relevant:platform===filter.value))&&text.toLowerCase().includes(search.value.toLowerCase());
     item.hidden=!visible;item.style.background=relevant?"rgba(128,245,210,.07)":"";
    });
   }
   search.addEventListener("input",apply);filter.addEventListener("change",apply);
   const observer=new MutationObserver(apply);observer.observe(list,{childList:true,subtree:true,characterData:true});chatObservers.push(observer);apply();
   return mount;
  };
  const baseStop=workspace.stop;
  workspace.stop=function(){chatObservers.forEach(function(observer){observer.disconnect();});chatObservers=[];if(baseStop)baseStop();};
  const baseLoad=workspace.load;
  workspace.load=async function(){const baseHealthy=baseLoad?await baseLoad():true;const managementHealthy=await loadManagement();return baseHealthy!==false&&managementHealthy;};
  return workspace;
 };
})(window);
