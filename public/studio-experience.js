/* BOB LOST STUDIO — production workspace shell.
   Presentation-only DOM composition. Existing controls, listeners, routes and state stay in place. */
(()=> {
 const start=()=>{
  const studio=document.getElementById("studio");
  const layout=document.getElementById("studioLayout");
  const nav=layout?.querySelector(".dashboard-nav")||studio?.querySelector("#studioMenuDrawer .dashboard-nav");
  const pages=layout?.querySelector("#dashboardPages");
  const header=studio?.querySelector(":scope > .top");
  if(!studio||!layout||!nav||!pages||!header||studio.dataset.productionShell==="ready")return false;
  const carbon=document.documentElement.dataset.studioSkin==="carbon";
  const newVisual=carbon&&document.documentElement.dataset.blVisual==="studio";
  studio.dataset.productionShell="ready";
  studio.classList.add("production-studio");

  const shell=document.createElement("div");shell.className="production-shell";
  const sidebar=document.createElement("aside");sidebar.className="production-sidebar";
  const goHome=()=>{
   if(document.body.classList.contains("deck-chat-fullscreen")){
    const backToStudio=document.getElementById("openChatDeck");
    if(backToStudio){backToStudio.click();return;}
   }
   nav.querySelector('[data-page="overview"]')?.click();
  };
  const makeBrandHome=(brand)=>{
   brand.setAttribute("role","button");
   brand.setAttribute("tabindex","0");
   brand.setAttribute("aria-label","BOB LOST STUDIO — voltar para Início");
   brand.setAttribute("title","Voltar para Início");
   brand.addEventListener("click",goHome);
   brand.addEventListener("keydown",event=>{
    if(event.key==="Enter"||event.key===" "){event.preventDefault();goHome();}
   });
  };
  const sidebarBrand=document.createElement("div");sidebarBrand.className="production-sidebar-brand";
  sidebarBrand.innerHTML='<span class="production-brand-mark">BL</span><span><b>BOB LOST</b><small>TRANSMISSION STUDIO</small></span>';
  makeBrandHome(sidebarBrand);
  const navGroups=[
   {title:null,ids:["overview","live"]},
   {title:"PRODUÇÃO",ids:["scenes","overlays","audio","deck"]},
   {title:"PLATAFORMAS",ids:["clips","modcenter","links"]},
   {title:"PREFERÊNCIAS",ids:["settings","tutorials","report-bugs","about"]}
  ];
  if(newVisual){
   navGroups[1].ids.splice(1,0,"editor");
   navGroups[1].ids.push("library","transitions");
   navGroups[3].ids.push("privacy","support");
  }
  const labels={editor:"Editor de cenas",library:"Biblioteca",transitions:"Transições",privacy:"Privacidade",support:"Central de suporte",live:newVisual?"Transmissão e gravação":"Live Stream",about:"Sobre",tutorials:"Central de Ajuda","overview":"Visão geral","scenes":"Cenas","overlays":"Overlays","audio":"Áudio / Mixer","deck":"Deck + Chat","clips":"CLIPS","modcenter":"MOD CENTER","links":"Conexões","settings":"Configurações","report-bugs":newVisual?"Suporte / Reportar bugs":"Reportar bugs"};
  const icons={editor:"✎",library:"▧",transitions:"⇄",privacy:"◇",support:"?",about:"ⓘ",tutorials:"?","overview":"▦","scenes":"▣","overlays":"◫","audio":"≋","deck":"▤","clips":"✂","modcenter":"◉","links":"⌁","settings":"⚙","report-bugs":"⚑"};
  const groupedButtons=new Set();
  navGroups.forEach(group=>{
   const section=document.createElement("section");section.className="production-nav-group";
   if(group.title){
    const heading=document.createElement("div");heading.className="production-nav-label";heading.textContent=group.title;section.appendChild(heading);
    section.setAttribute("aria-label",group.title);
   }else section.classList.add("production-nav-start");
   group.ids.forEach(id=>{
    let button=nav.querySelector('[data-page="'+id+'"]')||nav.querySelector('[data-bl-shortcut="'+id+'"]');
    if(id==="report-bugs")button=Array.from(nav.querySelectorAll("button")).find(b=>/Reportar Bugs/i.test(b.textContent));
    if(!button||groupedButtons.has(button))return;
    groupedButtons.add(button);
    button.classList.add("production-nav-item");
    button.innerHTML='<span class="production-nav-icon" aria-hidden="true">'+(icons[id]||"•")+'</span><span>'+labels[id]+'</span><span class="production-nav-arrow" aria-hidden="true">›</span>';
    if(id==="live"){
     button.innerHTML='<span class="production-nav-icon" aria-hidden="true"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"><circle cx="12" cy="12" r="2"/><path d="M7 7a7 7 0 0 0 0 10m10-10a7 7 0 0 1 0 10M4 4a11 11 0 0 0 0 16M20 4a11 11 0 0 1 0 16"/></svg></span><span class="studio-nav-live-copy"><b>'+(newVisual?"Transmissão e gravação":"Live Stream")+'</b><small>Transmitir e gravar</small></span><span class="production-nav-arrow" aria-hidden="true">›</span>';
    }
    section.appendChild(button);
    if(id==="modcenter"){
     const sections=document.getElementById("studioModSections");
     if(sections)section.appendChild(sections);
    }
   });
   if(section.querySelector("button"))nav.appendChild(section);
  });
  const ungroupedButtons=Array.from(nav.querySelectorAll(":scope > button")).filter(button=>!groupedButtons.has(button));
  if(ungroupedButtons.length){
   const section=document.createElement("section");section.className="production-nav-group";
   const heading=document.createElement("div");heading.className="production-nav-label";heading.textContent="OUTRAS ÁREAS";section.appendChild(heading);
   ungroupedButtons.forEach(button=>{groupedButtons.add(button);button.classList.add("production-nav-item");section.appendChild(button);});
   nav.appendChild(section);
  }
  sidebar.insertBefore(sidebarBrand,sidebar.firstChild);
  const menuDrawer=document.getElementById("studioMenuDrawer");
  if(menuDrawer){menuDrawer.appendChild(nav);sidebar.classList.add("has-hamburger-menu");}
  else sidebar.appendChild(nav);
  const sidebarFoot=document.createElement("div");sidebarFoot.className="production-sidebar-foot";
  sidebarFoot.innerHTML='<span class="production-online-indicator"></span><span>AMBIENTE DO STUDIO</span><b>●</b>';
  sidebar.appendChild(sidebarFoot);

  const workspace=document.createElement("main");workspace.className="production-workspace";
  const workspaceHead=document.createElement("div");workspaceHead.className="production-workspace-head";
  workspaceHead.innerHTML='<div><span class="production-eyebrow">LIVE PRODUCTION / WORKSPACE</span><h1 id="productionPageTitle">Visão geral</h1><p id="productionPageSubtitle">Sua central de transmissão em um só lugar.</p></div><div class="production-workspace-tools"></div>';
  const tools=workspaceHead.querySelector(".production-workspace-tools");
  const connection=document.getElementById("connection");if(connection)tools.appendChild(connection);
  const theme=document.getElementById("studioThemeToggle");
  if(theme){
   const target=carbon?pages.querySelector("#page-settings"):null;
   if(target){
    const appearance=document.createElement("section");
    appearance.className="panel carbon-appearance";
    const title=document.createElement("h2");title.textContent="Aparência";
    appearance.append(title,theme);target.prepend(appearance);
   }else tools.appendChild(theme);
  }
  const openChat=document.getElementById("openChatDeck");if(openChat)tools.appendChild(openChat);
  const actions=header.querySelector(".top-actions");
  if(actions){const logout=Array.from(actions.children).find(el=>el.textContent.trim()==="SAIR");if(logout)tools.appendChild(logout);}
  // The approved header also offers a quick appearance control. It delegates
  // to the original persisted theme button rather than maintaining new state.
  if(newVisual&&theme&&actions){
   const quick=document.createElement("button");quick.type="button";quick.id="blQuickTheme";quick.className="secondary";
   const updateQuick=()=>{
    const light=document.documentElement.dataset.studioTheme==="light";
    quick.textContent=light?"☾":"☼";
    quick.setAttribute("aria-label",light?"Ativar tema escuro":"Ativar tema claro");
    quick.title=quick.getAttribute("aria-label");
   };
   quick.addEventListener("click",()=>theme.click());
   const watcher=new MutationObserver(updateQuick);
   watcher.observe(document.documentElement,{attributes:true,attributeFilter:["data-studio-theme"]});
   updateQuick();actions.appendChild(quick);
  }
  const content=document.createElement("div");content.className="production-page-content";
  content.appendChild(pages);
  workspace.append(workspaceHead,content);
  const mobileBrand=document.createElement("div");mobileBrand.className="production-mobile-brand";
  mobileBrand.innerHTML='<span class="production-brand-mark">BL</span><b>BOB LOST <i>STUDIO</i></b>';
  makeBrandHome(mobileBrand);
  header.classList.add("production-topbar");
  header.querySelector(":scope > div:first-child")?.remove();
  header.insertBefore(mobileBrand,header.firstChild);
  header.querySelector(".status")?.remove();
  shell.append(sidebar,workspace);
  layout.replaceChildren(shell);
  studio.insertBefore(header,layout);

  const overview=pages.querySelector("#page-overview");
  if(overview&&!carbon&&!overview.querySelector(".production-home-hero")){
   const hero=document.createElement("section");hero.className="production-home-hero";
   hero.innerHTML='<div class="production-home-copy"><span class="production-eyebrow">SEU AMBIENTE DE TRANSMISSÃO</span><h2>Controle sua live.<br><em>Do seu jeito.</em></h2><p>Cenas, áudio, overlays e plataformas em uma única central de produção.</p><div class="production-home-actions"><button type="button" class="production-primary-action" data-open-page="scenes">Abrir produção <span>→</span></button><button type="button" class="production-secondary-action" id="productionOpenDeck">Abrir Deck + Chat</button></div></div><div class="production-home-art" aria-hidden="true"><div class="production-monitor"><div class="production-monitor-top"><i></i><i></i><i></i><span>STUDIO MONITOR</span></div><div class="production-monitor-screen"><div class="production-screen-grid"></div><b>LIVE</b><small>PRODUCTION READY</small></div><div class="production-monitor-base"></div></div><div class="production-orbit orbit-one"></div><div class="production-orbit orbit-two"></div></div>';
   overview.insertBefore(hero,overview.querySelector(".studio-audio-summary"));
   hero.querySelector('[data-open-page="scenes"]').addEventListener("click",()=>nav.querySelector('[data-page="scenes"]')?.click());
   hero.querySelector("#productionOpenDeck").addEventListener("click",()=>document.getElementById("openChatDeck")?.click());
   const grid=document.createElement("div");grid.className="production-module-grid";
   const modules=[["scenes","▣","CENAS","Monte e alterne suas cenas."],["overlays","◫","OVERLAYS","Gerencie fontes e elementos."],["audio","≋","MIXER","Controle o microfone e o áudio."],["deck","▤","DECK + CHAT","Acesse os comandos da transmissão."],["clips","✂","CLIPS","Ferramentas de clipes."],["modcenter","◉","MOD CENTER","Chat e moderação unificados."]];
   modules.forEach(([id,icon,title,desc])=>{
    const card=document.createElement("button");card.type="button";card.className="production-module-card";
    card.innerHTML='<span class="production-module-icon">'+icon+'</span><span class="production-module-copy"><b>'+title+'</b><small>'+desc+'</small></span><span class="production-module-arrow">↗</span>';
    card.addEventListener("click",()=>nav.querySelector('[data-page="'+id+'"]')?.click());grid.appendChild(card);
   });
   overview.appendChild(grid);
  }
  const overviewPage=pages.querySelector("#page-overview");
  const scenesPage=pages.querySelector("#page-scenes");
  const scenePanel=scenesPage?.querySelector("#scenes")?.closest(".panel");
  const previewCard=document.querySelector("#studioLivePreview")?.closest(".studio-preview-card");
  const previewPane=document.querySelector("#chatDeckView .studio-preview-pane");
  const mixerPane=document.getElementById("studioMixerPane");
  const mixerControls=document.querySelector("#chatDeckView .studio-mixer-pane .audio-control");
  let controlRoom=null;
  if(!carbon&&overviewPage&&scenePanel&&previewCard&&previewPane&&mixerPane&&mixerControls){
   controlRoom=document.createElement("section");controlRoom.className="production-control-room";
   controlRoom.innerHTML='<div class="production-dock production-dock-preview"><div class="production-dock-heading"><span>MONITOR DE PROGRAMA</span><b><i></i> PRÉVIA</b></div><div class="production-preview-mount"></div></div><div class="production-dock production-dock-scenes"><div class="production-dock-heading"><span>SELETOR DE CENAS</span><b>LIVE CONTROL</b></div><div class="production-scenes-mount"></div></div><div class="production-dock production-dock-mixer"><div class="production-dock-heading"><span>MIXER</span><b>ÁUDIO</b></div><div class="production-mixer-mount"></div></div>';
   overviewPage.insertBefore(controlRoom,overviewPage.firstChild);
   const moveTo=(node,target)=>{if(node&&target&&node.parentElement!==target)target.appendChild(node);};
   const syncWorkspace=()=>{
    const active=nav.querySelector("[data-page].active")?.dataset.page||"overview";
    if(active==="overview"){
     moveTo(scenePanel,controlRoom.querySelector(".production-scenes-mount"));
     moveTo(previewCard,controlRoom.querySelector(".production-preview-mount"));
     moveTo(mixerControls,controlRoom.querySelector(".production-mixer-mount"));
    }else{
     moveTo(scenePanel,scenesPage);
     moveTo(previewCard,previewPane);
     if(active!=="audio")moveTo(mixerControls,mixerPane);
    }
   };
   window.addEventListener("click",event=>{
    if(event.target.closest("#openChatDeck"))requestAnimationFrame(syncWorkspace);
   });
   nav.addEventListener("click",()=>requestAnimationFrame(syncWorkspace));
   syncWorkspace();
  }
  const titleMap={library:["Biblioteca","Arquivos reais da sua conta."],transitions:["Transições","Configure o stinger e o áudio."],live:[newVisual?"Transmissão e gravação":"Live Stream","Transmissão, gravação e controle pelo Deck."],about:["Sobre","Informações do Studio."],tutorials:["Central de Ajuda","Busque guias e soluções para sua produção."],overview:[newVisual?"Início":carbon?"Estúdio":"Visão geral","Status da operação e atalhos da sua central."],scenes:["Cenas","Prepare a composição e controle o que aparece na transmissão."],overlays:["Overlays","Fontes, mídia, widgets e camadas da sua produção."],audio:["Mixer de áudio","Entradas, ganho e monitoramento do microfone."],clips:["CLIPS","Gerencie a captura e os atalhos de clipes."],modcenter:["MOD CENTER","Chat, canais e moderação em um só lugar."],links:["Conexões","Integrações e endereços de saída."],deck:["Deck + Chat","Comandos rápidos e chat ao vivo."],settings:["Preferências","Transições e configurações do ambiente."]};
  const updateTitle=()=>{
   const selected=nav.querySelector("[data-page].active,[data-bl-shortcut].active"),active=selected?.dataset.page||selected?.dataset.blShortcut||"overview",data=titleMap[active]||titleMap.overview;
   const t=document.getElementById("productionPageTitle"),sub=document.getElementById("productionPageSubtitle");
   if(t)t.textContent=data[0];if(sub)sub.textContent=data[1];

  };
  nav.addEventListener("click",event=>{if(event.target.closest("button"))requestAnimationFrame(updateTitle);});
  if(carbon){
   const pageWatcher=new MutationObserver(updateTitle);
   pageWatcher.observe(nav,{subtree:true,attributes:true,attributeFilter:["class"]});
  }
  updateTitle();
  return true;
 };
 if(!start()){
  const observer=new MutationObserver(()=>{if(start())observer.disconnect();});
  observer.observe(document.documentElement,{childList:true,subtree:true});
  setTimeout(()=>observer.disconnect(),20000);
 }
})();
