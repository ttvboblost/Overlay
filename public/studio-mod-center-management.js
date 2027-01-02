(function extendBobLostModCenter(global){
 "use strict";
 const original=global.BobLostStudioModCenter&&global.BobLostStudioModCenter.createWorkspace;
 if(typeof original!=="function")return;
 global.BobLostStudioModCenter.createWorkspace=function(makePage){
  const workspace=original(makePage),page=workspace.page,shell=page.querySelector(".modcenter-module");
  if(!shell)return workspace;
  const nav=shell.querySelector(".module-sidebar-nav"),main=shell.querySelector(".module-main");
  const titles={
   live:["Prévia / Chat","Acompanhe Twitch, YouTube e Kick na mesma tela."],
   channels:["Canais","Cadastre, organize, favorite e gerencie seus canais."],
   events:["Eventos","Histórico de conexões, mensagens e moderação."],
   moderation:["Moderação","Preferências e sinais para acompanhar o chat."],
   settings:["Configurações","Perfil e preferências do workspace."],
   connections:["Conexões","Estado das autorizações Twitch, YouTube e Kick."],
   about:["Sobre","Informações e recursos do MOD CENTER."]
  };
  const views={live:shell.querySelector('.module-view[data-mod-panel="live"]')};
  if(views.live){views.live.hidden=false;views.live.inert=false;}
  // A Prévia / Chat já é criada pelo módulo-base. Não recriar seu botão nem seu painel.
  Object.keys(titles).filter(function(id){return id!=="live";}).forEach(function(id){
   let button=nav.querySelector('[data-mod-view="'+id+'"]');
   if(!button){button=document.createElement("button");button.type="button";button.className="module-side-link";button.dataset.modView=id;}
   button.dataset.modViewId="modcenter-"+id;button.dataset.modTab=id;
   const icon=document.createElement("span");icon.textContent=({channels:"◉",events:"◷",moderation:"⚑",settings:"⚙",connections:"⌁",about:"ⓘ"})[id];
   const label=document.createElement("span");label.textContent=titles[id][0];button.replaceChildren(icon,label);nav.appendChild(button);
   let panel=main.querySelector('[data-mod-panel="'+id+'"]');
   if(!panel){panel=document.createElement("section");panel.className="module-view hidden";panel.dataset.modPanel=id;}
   panel.dataset.modPanelId="modcenter-"+id;
   const heading=panel.querySelector(".module-section-heading")||document.createElement("div");heading.className="module-section-heading";
   const wrap=document.createElement("div"),kicker=document.createElement("span"),title=document.createElement("h3"),desc=document.createElement("p");
   kicker.className="module-kicker";kicker.textContent="MOD CENTER / "+id.toUpperCase();title.textContent=titles[id][0];desc.textContent=titles[id][1];
   wrap.append(kicker,title,desc);heading.replaceChildren(wrap);if(!heading.parentElement)panel.appendChild(heading);
   let host=panel.querySelector('[data-mod-management-host="'+id+'"]');
   if(!host){host=document.createElement("div");host.dataset.modManagementHost=id;}
   panel.appendChild(host);if(!panel.parentElement)main.appendChild(panel);views[id]=panel;panel.hidden=true;panel.setAttribute("aria-hidden","true");panel.inert=true;panel.style.setProperty("display","none","important");
  });
  if(!views.live)throw new Error("Painel principal do MOD CENTER não encontrado.");
  const titleEl=shell.querySelector("#modCenterModuleTitle"),descEl=shell.querySelector("#modCenterModuleDescription");
  function activate(id,navigateOuter=true){
   if(!Object.prototype.hasOwnProperty.call(titles,id))return false;
   // Os atalhos do drawer são rotas internas do MOD CENTER. Primeiro abre a página
   // principal do módulo; só depois seleciona a subview solicitada.
   const outerRoute=document.querySelector('.dashboard-nav [data-page="modcenter"]');
   if(navigateOuter&&outerRoute&&!outerRoute.classList.contains("active"))outerRoute.click();
   else if(navigateOuter&&page&&page.classList.contains("hidden")){
    const root=page.parentElement;
    if(root)root.querySelectorAll(":scope > .dashboard-page").forEach(function(item){item.classList.toggle("hidden",item!==page);});
    page.classList.remove("hidden");
   }
   // O painel live pode ser movido para modCenterPreviewHost por navigateDashboard().
   // Por isso a navegação usa as referências registradas em views, não apenas descendants de shell.
   Object.keys(views).forEach(function(viewId){
    if(viewId!==id)clearPanelErrors(viewId);
    const el=views[viewId];
    if(!el)return;
    const selected=viewId===id;
    el.hidden=!selected;
    el.classList.toggle("hidden",!selected);
    // Restore the responsive Preview / Chat grid when opening this view.
    if(selected&&viewId==="live")el.style.removeProperty("display");
    else el.style.setProperty("display",selected?"block":"none","important");
    el.setAttribute("aria-hidden",String(!selected));
    el.inert=!selected;
   });
   shell.querySelectorAll("[data-mod-view]").forEach(function(el){
    const selected=el.dataset.modView===id;
    el.classList.toggle("active",selected);
    el.setAttribute("aria-current",selected?"page":"false");
   });
   if(titleEl)titleEl.textContent=titles[id][0];
   if(descEl)descEl.textContent=titles[id][1];
   shell.dataset.activeModView=id;
   shell.dataset.activeModTab=id;
   nav.querySelectorAll("[data-mod-view]").forEach(function(button){button.classList.toggle("active",button.dataset.modView===id);button.setAttribute("aria-current",button.dataset.modView===id?"page":"false");});
   return true;
  }
  nav.addEventListener("click",function(event){
   const button=event.target.closest("[data-mod-view]");
   if(!button||!nav.contains(button))return;
   const id=button.dataset.modView;
   if(!Object.prototype.hasOwnProperty.call(titles,id))return;
   event.preventDefault();
   activate(id);
   if(id!=="live")void loadManagement();
  });
  async function api(path,options){
   const response=await fetch(path,Object.assign({credentials:"same-origin",cache:"no-store",headers:{"Content-Type":"application/json"}},options||{}));
   const data=await response.json().catch(function(){return {};});
   if(!response.ok)throw new Error(data.message||data.error||"Falha ao acessar o MOD CENTER.");
   return data;
  }
  function post(path,body){return api(path,{method:"POST",body:JSON.stringify(body)});}
  function normalizePreferences(value){const source=value&&typeof value==="object"&&!Array.isArray(value)?value:{};const read=(key,fallback=false)=>{const item=source?.[key];if(typeof item==="boolean")return item;if(item===1||item==="true")return true;if(item===0||item==="false")return false;return fallback;};return{highlight_links:read("highlight_links",false),highlight_caps:read("highlight_caps",false),notifications:read("notifications",false),show_events:read("show_events",false),auto_moderation:read("auto_moderation",false),blocked_words:Array.isArray(source.blocked_words)?source.blocked_words.filter(item=>typeof item==="string"):[],trusted_users:Array.isArray(source.trusted_users)?source.trusted_users.filter(item=>typeof item==="string"):[]};}
  let data=null,channels=[],chatObservers=[],credentials=null;
  function channelGroupKey(channel){const custom=String(channel?.custom_name||"").trim();return custom?"package:"+custom.toLocaleLowerCase():"channel:"+String(channel?.id||"");}
  function groupChannels(items){const groups=new Map();for(const channel of items){const key=channelGroupKey(channel);if(!groups.has(key))groups.set(key,{key,name:String(channel.custom_name||"").trim()||channel.display_name||channel.login||"Canal",channels:[]});groups.get(key).channels.push(channel);}return Array.from(groups.values());}
  function platformName(platform){return ({twitch:"Twitch",youtube:"YouTube",kick:"Kick"})[platform]||"Canal";}
  function groupLabel(group){const platforms=Array.from(new Set(group.channels.map(channel=>platformName(channel.platform))));return group.name+(platforms.length?" · "+platforms.join(" + "):"");}
  function panel(id){return shell.querySelector('[data-mod-management-host="'+id+'"]');}
  function message(host,text){if(!host)return null;const p=document.createElement("p");p.className="small";p.dataset.modError="true";p.setAttribute("role","status");p.textContent=String(text??"Ocorreu um erro.");host.appendChild(p);return p;}
  function clearPanelErrors(id){const host=panel(id);host?.querySelectorAll?.("[data-mod-error]").forEach(function(item){item.remove();});}
  function showPanelError(id,error){const host=panel(id);if(!host)return;clearPanelErrors(id);message(host,error?.message||error||"Não foi possível carregar esta aba.");}
  function button(text,fn){const b=document.createElement("button");b.type="button";b.className="secondary";b.textContent=text;b.addEventListener("click",fn);return b;}
  function card(){const el=document.createElement("section");el.className="panel";el.style.marginBottom="10px";return el;}
  async function reloadChannels(){try{const result=await api("/api/mod-center/channels");const rows=Array.isArray(result?.channels)?result.channels:[];channels=rows.filter(function(item){return item&&typeof item==="object"&&!Array.isArray(item);});renderChannels();return channels;}catch(error){channels=Array.isArray(channels)?channels:[];showPanelError("channels",error);return channels;}}
  function renderChannels(){
   const host=panel("channels");if(!host)return;host.replaceChildren();
   const form=document.createElement("form");form.className="panel";form.style.display="grid";form.style.gridTemplateColumns="repeat(auto-fit,minmax(145px,1fr))";form.style.gap="9px";form.noValidate=true;
   form.innerHTML='<label class="small">PLATAFORMA<select name="platform" required style="display:block;width:100%;margin-top:5px"><option value="twitch">Twitch</option><option value="youtube">YouTube</option><option value="kick">Kick</option></select></label><label class="small">NOME DO CANAL OU LINK<input name="input" required maxlength="500" placeholder="Nome, @handle ou URL do canal" style="display:block;width:100%;margin-top:5px"></label><label class="small">NOME PERSONALIZADO<input name="custom_name" maxlength="80" placeholder="Opcional" style="display:block;width:100%;margin-top:5px"></label><button type="submit">＋ Adicionar canal</button><p class="small" data-channel-feedback role="status" aria-live="polite"></p>';
   form.addEventListener("submit",async function(event){
    event.preventDefault();
    const values=new FormData(form),submit=form.querySelector('button[type="submit"]'),platform=String(values.get("platform")||"").toLowerCase(),input=String(values.get("input")||"").trim(),customName=String(values.get("custom_name")||"").trim(),feedback=form.querySelector("[data-channel-feedback]");
    const showFeedback=function(text,kind){if(feedback){feedback.textContent=text;feedback.dataset.kind=kind||"info";feedback.hidden=false;}};
    if(!["twitch","youtube","kick"].includes(platform)){showFeedback("Selecione Twitch, YouTube ou Kick.","error");return;}
    if(!input){showFeedback("Informe o nome, @handle ou link do canal.","error");form.querySelector('[name="input"]')?.focus();return;}
    if(input.length>500){showFeedback("O endereço do canal ultrapassa o limite de 500 caracteres.","error");return;}
    submit.disabled=true;showFeedback("Validando e adicionando canal…","pending");
    try{
     const result=await post("/api/mod-center/channels/add",{platform,input,custom_name:customName});
     const added=result?.channel;
     if(!added||!added.id||added.platform!==platform||!added.provider_id)throw new Error("A API respondeu sem confirmar o canal salvo. Atualize a lista antes de tentar novamente.");
     const existingIndex=channels.findIndex(function(item){return item?.id===added.id;});
     if(existingIndex>=0)channels[existingIndex]=added;else channels=[...channels,added];
     channels.sort(function(a,b){return Number(a?.sort_order??0)-Number(b?.sort_order??0);});
     renderChannels();if(workspace.load)await workspace.load();
     const currentHost=panel("channels"),label=added.custom_name||added.display_name||added.login||input;
     message(currentHost,"Canal "+label+" adicionado com sucesso à lista "+(platformName(platform))+".");
    }catch(error){
     const reason=error?.message||"Falha desconhecida ao adicionar o canal.";
     if(feedback?.isConnected)showFeedback(reason,"error");else message(panel("channels"),reason);
     console.error("[MOD CENTER CHANNEL ADD]");
    }finally{
     if(submit.isConnected)submit.disabled=false;
    }
   });
   host.appendChild(form);
   if(channels.some(c=>c.platform==="kick"&&c.is_owner)){const tip=document.createElement("p");tip.className="small";tip.textContent="Kick: seu canal é incluído automaticamente. Adicione outros pelo nome ou link para acompanhar a prévia. A API pública não oferece importação de canais moderados.";host.appendChild(tip);}
   const moderatedButton=button("Importar meus canais moderados da Twitch",async function(){
    moderatedButton.disabled=true;moderatedStatus.textContent="Consultando canais em que sua conta é moderadora…";
    try{const result=await post("/api/mod-center/channels/import-moderated",{});moderatedStatus.textContent=result.message||"Canais moderados importados.";await reloadChannels();if(workspace.load)await workspace.load();}
    catch(error){moderatedStatus.textContent="Não foi possível importar: "+(error?.message||"erro desconhecido");}
    finally{moderatedButton.disabled=false;}
   });
   moderatedButton.type="button";moderatedButton.style.marginTop="8px";
   const moderatedStatus=document.createElement("p");moderatedStatus.className="small";moderatedStatus.setAttribute("role","status");moderatedStatus.setAttribute("aria-live","polite");
   host.append(moderatedButton,moderatedStatus);
   const toolbar=document.createElement("div");toolbar.style.cssText="display:grid;grid-template-columns:minmax(0,1fr) auto;gap:8px;margin:10px 0";
   const search=document.createElement("input");search.type="search";search.placeholder="Pesquisar canais…";search.setAttribute("aria-label","Pesquisar canais");
   const filter=document.createElement("select");filter.setAttribute("aria-label","Filtrar canais");filter.innerHTML='<option value="all">Todos</option><option value="favorites">Favoritos</option><option value="twitch">Twitch</option><option value="youtube">YouTube</option><option value="kick">Kick</option>';
   toolbar.append(search,filter);host.appendChild(toolbar);
   const recent=channels.filter(function(channel){return channel?.last_accessed_at;}).sort(function(a,b){return String(b.last_accessed_at).localeCompare(String(a.last_accessed_at));}).slice(0,8);
   if(recent.length){const recentBox=card(),recentTitle=document.createElement("strong"),recentItems=document.createElement("div");recentTitle.textContent="CANAIS RECENTES";recentItems.style.cssText="display:flex;flex-wrap:wrap;gap:6px;margin-top:8px";groupChannels(recent).forEach(function(group){const b=button(groupLabel(group),function(){const select=shell.querySelector("#modCenterChannel");if(select){select.value=group.key;select.dispatchEvent(new Event("change",{bubbles:true}));activate("live");}});recentItems.appendChild(b);});recentBox.append(recentTitle,recentItems);host.appendChild(recentBox);}
   const list=document.createElement("div");host.appendChild(list);
   function draw(){
    list.replaceChildren();
    const visible=channels.filter(function(channel){const matches=filter.value==="all"||(filter.value==="favorites"&&channel.favorite)||(channel.platform===filter.value);return matches&&(String(channel.custom_name||"")+" "+String(channel.display_name||"")+" "+String(channel.login||"")).toLocaleLowerCase().includes(search.value.toLocaleLowerCase());});
    if(!visible.length){message(list,channels.length?"Nenhum canal encontrado com esses filtros.":"Nenhum canal cadastrado. Adicione um canal acima.");return;}
    groupChannels(visible).forEach(function(group){
     const packageCard=card();packageCard.style.display="grid";packageCard.style.gap="9px";
     const heading=document.createElement("div");heading.style.cssText="display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap";
     const title=document.createElement("strong");title.textContent=group.name;
     const platforms=document.createElement("div");platforms.style.cssText="display:flex;gap:5px;flex-wrap:wrap";
     group.channels.forEach(function(channel){const badge=document.createElement("span");badge.textContent=platformName(channel.platform).toUpperCase();badge.style.cssText="font-size:10px;font-weight:800;padding:3px 7px;border-radius:6px;background:"+(channel.platform==="kick"?"#53fc1824":channel.platform==="twitch"?"#9147ff24":"#ff303024")+";color:"+(channel.platform==="kick"?"#a0fa7e":channel.platform==="twitch"?"#bf9aff":"#ff7777");platforms.appendChild(badge);});
     const selectPackage=button("Selecionar pacote",function(){const select=shell.querySelector("#modCenterChannel");if(select){select.value=group.key;select.dispatchEvent(new Event("change",{bubbles:true}));activate("live");}});
     heading.append(title,platforms,selectPackage);packageCard.appendChild(heading);
     group.channels.forEach(function(channel){
      const index=channels.findIndex(function(item){return item.id===channel.id;});
      const child=document.createElement("div");child.style.cssText="display:grid;grid-template-columns:minmax(0,1fr);gap:6px;padding:9px;border:1px solid var(--border,#344);border-radius:9px";
      const info=document.createElement("div"),meta=document.createElement("p"),last=document.createElement("p");meta.className="small";meta.textContent=(platformName(channel.platform).toUpperCase())+" · "+(channel.login||channel.display_name);last.className="small";last.textContent=channel.last_accessed_at?"Último acesso: "+new Date(channel.last_accessed_at).toLocaleString("pt-BR"):"Ainda não selecionado";info.append(meta,last);
      const actions=document.createElement("div");actions.style.cssText="display:flex;flex-wrap:wrap;gap:4px;min-width:0;max-width:100%";
      const addAction=function(label,fn){actions.appendChild(button(label,fn));};
      addAction(channel.favorite?"★":"☆",async function(){try{await post("/api/mod-center/channels/update",{id:channel.id,favorite:!channel.favorite});await reloadChannels();}catch(error){message(host,error.message);}});
      addAction("↑",async function(){if(index===0)return;const ids=channels.map(item=>item.id);[ids[index-1],ids[index]]=[ids[index],ids[index-1]];try{await post("/api/mod-center/channels/reorder",{ids});await reloadChannels();}catch(error){message(host,error.message);}});
      addAction("↓",async function(){if(index===channels.length-1)return;const ids=channels.map(item=>item.id);[ids[index+1],ids[index]]=[ids[index],ids[index+1]];try{await post("/api/mod-center/channels/reorder",{ids});await reloadChannels();}catch(error){message(host,error.message);}});
      addAction("Editar nome",async function(){const value=prompt("Nome personalizado do canal:",channel.custom_name||"");if(value===null)return;try{await post("/api/mod-center/channels/update",{id:channel.id,custom_name:value});await reloadChannels();}catch(error){message(host,error.message);}});
      if(channel.platform!=="kick"||!channel.is_owner)addAction("Remover plataforma",async function(){if(!confirm("Remover somente este canal da plataforma "+(platformName(channel.platform))+" do pacote?"))return;try{await post("/api/mod-center/channels/remove",{id:channel.id});await reloadChannels();if(workspace.load)await workspace.load();}catch(error){message(host,error.message);}});
      if(channel.platform==="kick")last.textContent=channel.previewOnly?"Prévia pública • chat do seu canal conectado":"Canal próprio conectado • chat unificado";
      addAction("Status",async function(){try{const result=await api("/api/mod-center/live?"+new URLSearchParams({channelId:channel.id}));last.textContent=(result.status==="live"?"AO VIVO":"OFFLINE")+(result.title?" · "+result.title:"");}catch(error){last.textContent=error.message;}});
      child.append(info,actions);packageCard.appendChild(child);
     });
     list.appendChild(packageCard);
    });
   }
   search.addEventListener("input",draw);filter.addEventListener("change",draw);draw();
  }
  let deckEditor=null;
  function renderDeckChannelSelection(host){
   const box=card(),heading=document.createElement("h3"),note=document.createElement("p");
   heading.textContent="Deck + Chat do Studio";
   note.className="small";
   note.textContent="Escolha a prévia e os canais do chat somente leitura. Salve para aplicar nos outros aparelhos ao abrir ou atualizar o Studio. A troca rápida no Deck vale só neste dispositivo.";
   box.id="deckPreferences";
   box.append(heading,note);
   host.appendChild(box);
   const channels=workspace.getDeckChannels();
   if(!channels.length){
    message(box,"Conecte sua conta Twitch, YouTube ou Kick em Conexões para liberar as opções.");
    return;
   }
   const scope=workspace.deckKey(),prefs=workspace.getDeckOptions();
   const editor={box,scope,dirty:false,saving:false,revision:workspace.getDeckRevision()};
   deckEditor=editor;
   box.addEventListener("change",()=>{editor.dirty=true;});
   const preview=document.createElement("select");
   preview.id="deckPreviewChannel";
   preview.setAttribute("aria-label","Canal da prévia");
   const names=channels.map(channel=>(platformName(channel.platform))+" · "+(channel.display_name||channel.login||"Seu canal"));
   channels.forEach((channel,index)=>preview.add(new Option(names[index],String(channel.id))));
   preview.value=prefs.preview;
   const chatTitle=document.createElement("h4");
   chatTitle.textContent="Canais do chat";
   box.append("Canal da prévia",preview,chatTitle);
   function toggle(text,checked){
    const label=document.createElement("label"),input=document.createElement("input");
    label.style.cssText="display:flex;gap:8px;align-items:center;min-height:42px";
    input.type="checkbox";input.checked=checked;input.style.width="18px";
    label.append(input,text);box.appendChild(label);
    return input;
   }
   const inputs=channels.map((channel,index)=>toggle(names[index],prefs.chat.includes(String(channel.id))));
   box.appendChild(document.createElement("hr"));
   const badges=toggle("Mostrar emblemas",prefs.badges);
   const emotes=toggle("Mostrar emotes do chat",prefs.emotes);
   const time=toggle("Mostrar horário",prefs.time);
   const scroll=toggle("Rolagem automática",prefs.scroll);
   const status=document.createElement("p");
   status.setAttribute("role","status");
   const save=button("Salvar Deck + Chat",async()=>{
    editor.saving=true;
    editor.dirty=false;
    save.disabled=true;status.textContent="Salvando na conta…";
    const chat=channels.filter((_,index)=>inputs[index].checked).map(c=>String(c.id));
    try{
     editor.revision=await workspace.syncDeck({preview:preview.value,chat,emotes:emotes.checked,badges:badges.checked,time:time.checked,scroll:scroll.checked},scope,editor.revision);
     status.textContent=editor.dirty?"Há novas alterações para salvar.":chat.length?"Escolhas salvas na sua conta.":"Prévia salva. O chat ficará vazio até você selecionar um canal.";
    }catch(error){editor.dirty=error.status!==409;status.textContent="Não foi possível salvar. "+error.message;}finally{editor.saving=false;save.disabled=false;}
   });
   box.append(save,status);
  }
  function renderEvents(){
   const host=panel("events");if(!host)return;host.replaceChildren();const events=data&&data.events||[];
   const filters=document.createElement("div");filters.className="segment";const list=document.createElement("div");let filter="all";
   function draw(){list.replaceChildren();const rows=events.filter(function(item){return filter==="all"||item.platform===filter;});if(!rows.length){message(list,"Nenhum evento registrado.");return;}rows.forEach(function(item){const row=card();const line=document.createElement("div"),time=document.createElement("time");line.textContent=(item.platform?item.platform.toUpperCase()+" · ":"")+item.description;time.className="small";time.textContent=new Date(item.created_at).toLocaleString("pt-BR");row.append(line,time);list.appendChild(row);});}
   [["all","Todos"],["twitch","Twitch"],["youtube","YouTube"],["kick","Kick"]].forEach(function(pair){const b=button(pair[1],function(){filter=pair[0];draw();});filters.appendChild(b);});host.append(filters,list);draw();
  }
  function renderModeration(){
   const host=panel("moderation");if(!host)return;host.replaceChildren();const prefs=normalizePreferences(data?.preferences??{});
   const form=document.createElement("form");form.className="panel";form.noValidate=true;form.innerHTML='<label style="display:flex;gap:10px;align-items:center;margin:12px 0"><input type="checkbox" name="highlight_links"> Destacar mensagens com links</label><label style="display:flex;gap:10px;align-items:center;margin:12px 0"><input type="checkbox" name="highlight_caps"> Destacar excesso de maiúsculas</label><label style="display:flex;gap:10px;align-items:center;margin:12px 0"><input type="checkbox" name="notifications"> Avisos de conexão</label><button type="submit">Salvar preferências</button>';
   ["highlight_links","highlight_caps","notifications"].forEach(function(key){const control=form.elements.namedItem(key);if(control)control.checked=Boolean(prefs?.[key]??false);});
   form.addEventListener("submit",async function(event){event.preventDefault();const body={};["highlight_links","highlight_caps","notifications"].forEach(function(key){const control=form.elements.namedItem(key);body[key]=Boolean(control?.checked??false);});const submit=form.querySelector('button[type="submit"]');if(submit)submit.disabled=true;try{await post("/api/mod-center/preferences",body);await loadWorkspaceData();message(panel("moderation"),"Preferências salvas.");}catch(error){message(panel("moderation"),error?.message||"Não foi possível salvar as preferências.");}finally{if(submit?.isConnected)submit.disabled=false;}});
   host.appendChild(form);
   const channels=(data&&data.channels||[]).filter(c=>c.platform!=="kick"||c.modBan===true);
   if(channels.length){
    const tools=card(),heading=document.createElement("h3"),note=document.createElement("p"),channel=document.createElement("select"),target=document.createElement("input"),duration=document.createElement("input"),reason=document.createElement("input"),actions=document.createElement("div");
    heading.textContent="Ações de moderação";note.className="small";note.textContent="Informe o ID do usuário na plataforma. Ações dependem das permissões da conta autorizada.";
    groupChannels(channels).forEach(function(group){const groupNode=document.createElement("optgroup");groupNode.label=group.name;group.channels.forEach(function(item){const option=document.createElement("option");option.value=item.id;option.textContent=(platformName(item.platform))+" · "+(item.display_name||item.login);groupNode.appendChild(option);});channel.appendChild(groupNode);});
    target.placeholder="ID do usuário na Twitch/Kick ou ID do canal YouTube";target.autocomplete="off";target.maxLength=128;target.required=true;target.style.width="100%";
    duration.type="number";duration.min="1";duration.max="1209600";duration.value="600";duration.placeholder="Duração em segundos";duration.style.width="100%";
    reason.placeholder="Motivo (opcional)";reason.maxLength=500;reason.style.width="100%";actions.style.display="flex";actions.style.flexWrap="wrap";actions.style.gap="8px";
    function runAction(action){return async function(){if(!target.value.trim())return message(tools,"Informe o ID do usuário.");if(!confirm("Confirmar ação "+action+" neste canal?"))return;try{await post("/api/mod-center/moderation/action",{channelId:channel.value,targetUserId:target.value.trim(),action,duration:Number(duration.value)||600,reason:reason.value});message(tools,"Ação de moderação enviada.");await loadWorkspaceData();}catch(error){message(tools,error.message);}};}
    actions.append(button("Timeout",runAction("timeout")),button("Banir",runAction("ban")),button("Desbanir",runAction("unban")));
    const clearButton=button("Limpar chat Twitch",async function(){if(!channel.selectedOptions[0]?.textContent.startsWith("Twitch"))return message(tools,"Limpeza total disponível apenas na Twitch.");if(!confirm("Limpar todas as mensagens visíveis deste chat Twitch?"))return;try{await post("/api/mod-center/moderation/clear",{channelId:channel.value});message(tools,"Comando de limpeza enviado.");}catch(error){message(tools,error.message);}});function syncClearButton(){clearButton.disabled=!channel.selectedOptions[0]?.textContent.startsWith("Twitch");}channel.addEventListener("change",syncClearButton);syncClearButton();actions.append(clearButton);
    tools.append(heading,note,channel,target,duration,reason,actions);host.appendChild(tools);
   }
  }
  function renderSettings(){
   const host=panel("settings");if(!host)return;
   // A focus or workspace refresh can finish between editing the preview and saving.
   if(deckEditor?.box.parentNode===host && (deckEditor.dirty||deckEditor.saving) && deckEditor.scope===workspace.deckKey()){
    for(const child of Array.from(host.children))if(child!==deckEditor.box)child.remove();
   }else{
    deckEditor=null;
    host.replaceChildren();
    renderDeckChannelSelection(host);
   }
   const form=document.createElement("form"),label=document.createElement("label"),input=document.createElement("input"),save=document.createElement("button");form.className="panel";
   label.className="small";label.textContent="NOME DE EXIBIÇÃO";input.name="display_name";input.required=true;input.maxLength=80;input.value=data&&data.profile&&data.profile.display_name||"";input.style.display="block";input.style.width="100%";input.style.margin="8px 0 12px";save.type="submit";save.textContent="Salvar perfil";form.append(label,input,save);
   form.addEventListener("submit",async function(event){event.preventDefault();if(!input.value.trim()){message(host,"Informe um nome de exibição.");input.focus();return;}save.disabled=true;try{await post("/api/mod-center/profile",{display_name:input.value});await loadWorkspaceData();message(panel("settings"),"Perfil atualizado.");}catch(error){message(panel("settings"),error?.message||"Não foi possível atualizar o perfil.");}finally{if(save.isConnected)save.disabled=false;}});host.appendChild(form);
   if(data&&data.isAdmin){
    const admin=card(),heading=document.createElement("h3"),note=document.createElement("p");heading.textContent="Credenciais de API · Administrador";note.className="small";note.textContent="Os segredos OAuth ficam protegidos no servidor do Bob Lost Studio. Esta tela mostra apenas o estado de configuração.";admin.append(heading,note);
    if(credentials&&!credentials.error){
     const tw=document.createElement("p"),yt=document.createElement("p");tw.className=yt.className="small";tw.textContent="Twitch: "+(credentials.twitchConfigured?"Configurada":"Não configurada");yt.textContent="YouTube: "+(credentials.youtubeConfigured?"Configurada":"Não configurada");admin.append(tw,yt);
     if(credentials.youtubeClientId){const id=document.createElement("p");id.className="small";id.textContent="YouTube Client ID: "+credentials.youtubeClientId;admin.appendChild(id);}
     [["Twitch Redirect URI",credentials.twitchRedirect],["YouTube Redirect URI",credentials.youtubeRedirect]].forEach(function(pair){const uri=document.createElement("p");uri.className="small";uri.style.overflowWrap="anywhere";uri.textContent=pair[0]+": "+pair[1];admin.appendChild(uri);const copy=button("Copiar "+pair[0],function(){if(navigator.clipboard&&pair[1])navigator.clipboard.writeText(pair[1]).then(()=>message(admin,"Redirect URI copiado."),()=>message(admin,"Não foi possível copiar o endereço."));});admin.appendChild(copy);});
    }else message(admin,credentials&&credentials.error?credentials.error:"Não foi possível consultar o estado das credenciais.");
    host.appendChild(admin);
   }
  }
  function renderConnections(){
   const host=panel("connections");if(!host)return;host.replaceChildren();
   const connections=data&&Array.isArray(data.connections)?data.connections:[];
   const cards=document.createElement("div");cards.style.display="grid";cards.style.gridTemplateColumns="repeat(auto-fit,minmax(190px,1fr))";cards.style.gap="10px";
   const platforms=data?.kickConfigured?["twitch","youtube","kick"]:["twitch","youtube"];
   platforms.forEach(function(platform){
    const item=connections.find(function(connection){return connection.platform===platform;});
    const card=cardElement(),heading=document.createElement("h3"),status=document.createElement("p");
    heading.textContent=platformName(platform);status.className="small";
    status.textContent=item?(item.status==="connected"?"Conectada · "+(item.account_name||"Conta autorizada"):"Não conectada"):"Não conectada";
    card.append(heading,status);
    if(item&&item.status==="connected"){
     const disconnect=button("Desconectar",async function(){
      const warning=platform==="youtube"?"Desconectar YouTube somente do Studio? Chat, prévia e moderação podem ser interrompidos. A autorização na conta Google não será revogada automaticamente, para proteger o login.":platform==="twitch"?"Desconectar Twitch do Studio e solicitar a revogação do token de acesso, quando aplicável? Isso pode interromper chat, prévia e moderação.":"Desconectar "+platformName(platform)+" do MOD CENTER?";
      if(!confirm(warning))return;
      disconnect.disabled=true;
      try{
       const result=await api(platform==="kick"?"/api/kick/connection":"/api/platform-connections/"+platform,{method:"DELETE"});
       if(platform==="kick"){await loadWorkspaceData();await reloadChannels();if(workspace.load)await workspace.load();}
       else{
        let refreshFailed=false;
        try{await loadWorkspaceData();await reloadChannels();if(workspace.load)await workspace.load();}catch{refreshFailed=true;}
        window.alert((result.message||"Atualize o status e confira as permissões na plataforma.")+(refreshFailed?" Não foi possível atualizar a tela; atualize manualmente.":""));
       }
      }catch(error){message(card,error.message);}finally{disconnect.disabled=false;}
     });card.appendChild(disconnect);
    }
    cards.appendChild(card);
   });
   host.appendChild(cards);
   const actions=cardElement(),note=document.createElement("p");note.className="small";note.textContent="A autorização é iniciada no próprio Bob Lost Studio. Ao concluir, você retorna ao Studio e os canais ficam disponíveis nesta central.";
   function openPlatformAuthorization(platform){if(window.startStudioNativeAuth)return window.startStudioNativeAuth(platform);window.dispatchEvent(new Event("bls-platform-oauth-start"));const popup=window.open("/auth/platform/"+platform,"bobLostStudio"+platform+"OAuth","popup,width=520,height=720");if(!popup){window.dispatchEvent(new Event("bls-platform-oauth-cancel"));message(host,"O navegador bloqueou a janela de autorização. Permita pop-ups para o Bob Lost Studio e tente novamente.");return;}try{popup.focus();}catch{}}
   const twitch=button("Autorizar / atualizar Twitch",function(){openPlatformAuthorization("twitch");});
   const youtube=button("Autorizar / atualizar YouTube",function(){openPlatformAuthorization("youtube");});
   actions.append(note,twitch,youtube);if(data?.kickConfigured)actions.append(button("Autorizar / atualizar Kick",()=>openPlatformAuthorization("kick")));host.appendChild(actions);
  }
  function cardElement(){const el=document.createElement("article");el.className="mod-management-card";el.style.cssText="border:1px solid var(--mod-border,rgba(255,255,255,.1));border-radius:12px;padding:14px;min-width:0";return el;}
  function renderAbout(){const host=panel("about");if(!host)return;host.replaceChildren();const item=card();const title=document.createElement("h3"),text=document.createElement("p");title.textContent="MOD CENTER · Community Control";text.className="small";text.textContent="Central privada de gerenciamento e moderação para Twitch e YouTube. Os canais, mensagens, eventos e preferências são gerenciados dentro do Bob Lost Studio, com isolamento por conta.";item.append(title,text);host.appendChild(item);}
  function renderWorkspace(){if(!data||typeof data!=="object"||Array.isArray(data))data={};data.preferences=normalizePreferences(data.preferences);data.channels=Array.isArray(data.channels)?data.channels:[];data.events=Array.isArray(data.events)?data.events:[];data.connections=Array.isArray(data.connections)?data.connections:[];renderEvents();renderModeration();renderSettings();renderConnections();renderAbout();}
  async function loadWorkspaceData(){try{const response=await api("/api/mod-center/workspace");data=response&&typeof response==="object"&&!Array.isArray(response)?response:{};data.preferences=normalizePreferences(data.preferences??{});data.channels=Array.isArray(data.channels)?data.channels.filter(Boolean):[];data.events=Array.isArray(data.events)?data.events.filter(Boolean):[];data.connections=Array.isArray(data.connections)?data.connections.filter(Boolean):[];credentials=null;if(data.isAdmin){try{credentials=await api("/api/mod-center/credentials");}catch(error){credentials={error:error?.message||String(error)};}}renderWorkspace();return data;}catch(error){data=null;credentials=null;["events","moderation","settings","connections","about"].forEach(function(id){showPanelError(id,error);});console.error("[MOD CENTER] Falha ao carregar dados de gerenciamento");return null;}}
  async function loadManagement(){try{const results=await Promise.allSettled([reloadChannels(),loadWorkspaceData()]);return results[0]?.status==="fulfilled"&&results[1]?.status==="fulfilled"&&Boolean(data);}catch(error){console.error("[MOD CENTER] Falha ao carregar abas");showPanelError(shell.dataset.activeModView||"live",error);return false;}}
  let oauthRefreshRunning=false;
  async function refreshAfterPlatformReturn(){
    if(oauthRefreshRunning||document.visibilityState==="hidden")return;
    oauthRefreshRunning=true;
    try{await loadWorkspaceData();if(workspace.load)await workspace.load();}catch(error){console.warn("MOD CENTER refresh after OAuth");}
    finally{oauthRefreshRunning=false;}
  }
  window.addEventListener("focus",refreshAfterPlatformReturn);
  document.addEventListener("visibilitychange",function(){if(document.visibilityState==="visible")refreshAfterPlatformReturn();});
  window.addEventListener("message",async function(event){const result=event.data;if(event.origin!==window.location.origin||!result||result.type!=="bob-lost-platform-oauth"||!["twitch","youtube","kick"].includes(result.platform))return;const host=panel("connections");if(result.result==="connected"){try{if(workspace.load)await workspace.load();else await loadManagement();message(host,(result.platformName(platform))+" conectada com sucesso ao Bob Lost Studio.");}catch(error){message(host,"Autorização concluída, mas não foi possível atualizar a tela: "+error.message);}}else if(result.result==="error"||result.result==="cancelled"){message(host,result.reason||"A autorização não foi concluída.");}});
  const topRefresh=shell.querySelector("#modCenterRefreshTop");if(topRefresh)topRefresh.addEventListener("click",function(){void loadWorkspaceData();});
  const baseMount=workspace.mountChat;
  workspace.mountChat=function(chatPane,options={}){
   const mount=baseMount(chatPane,options),list=mount&&mount.querySelector("[data-mod-chat-list]");
   if(!mount||!list||options.readOnly||mount.dataset.modEnhancements==="ready")return mount;
   mount.dataset.modEnhancements="ready";
   const toolbar=document.createElement("div");toolbar.style.cssText="display:grid;grid-template-columns:minmax(0,1fr) auto;gap:7px;align-items:center";
   const search=document.createElement("input");search.type="search";search.placeholder="Buscar mensagens…";search.setAttribute("aria-label","Buscar mensagens do MOD CENTER");search.style.minWidth="0";
   const filter=document.createElement("select");filter.setAttribute("aria-label","Filtrar mensagens");filter.innerHTML='<option value="all">Todas</option><option value="twitch">Twitch</option><option value="youtube">YouTube</option><option value="kick">Kick</option><option value="relevant">Relevantes</option>';
   toolbar.append(search,filter);mount.insertBefore(toolbar,list);
   function apply(){
    const prefs=normalizePreferences(data?.preferences);
    Array.from(list.children).forEach(function(item){
     const text=item.textContent||"",platform=item.dataset.platform||"";
     const relevant=((prefs?.highlight_links??false)&&(text.includes("http://")||text.includes("https://")))||((prefs?.highlight_caps??false)&&text.length>15&&text===text.toUpperCase()&&/[A-ZÀ-Ü]/.test(text));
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
  workspace.activateView=activate;
  workspace.getActiveView=function(){return shell.dataset.activeModView||"live";};
  workspace.load=async function(){const baseHealthy=baseLoad?await baseLoad():true;const managementHealthy=await loadManagement();return baseHealthy!==false&&managementHealthy;};
  activate("live",false);
  return workspace;
 };
})(window);
