(() => {
  "use strict";
  const root = document.documentElement,
    screen = document.currentScript.dataset.screen;
  root.dataset.bl = screen;
  const id = (x) => document.getElementById(x);
  const el = (tag, cls = "", text = "") => {
    const n = document.createElement(tag);
    n.className = cls;
    n.textContent = text;
    return n;
  };
  function icon(name) {
    const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    for (const [k, v] of Object.entries({
      width: 21,
      height: 21,
      viewBox: "0 0 24 24",
      stroke: "currentColor",
      "stroke-width": 1.9,
      fill: "none",
      "stroke-linecap": "round",
      "stroke-linejoin": "round",
      "aria-hidden": "true",
    }))
      svg.setAttribute(k, v);
    const tree = window.BLSIcons?.[name] || [];
    for (const [tag, attrs] of tree[0] === "svg" ? tree[2] : tree) {
      const item = document.createElementNS(svg.namespaceURI, tag);
      for (const [k, v] of Object.entries(attrs)) item.setAttribute(k, v);
      svg.append(item);
    }
    return svg;
  }
  function btn(label, ico, click, cls = "") {
    const b = el("button", "bl-btn " + cls);
    b.type = "button";
    if (ico) b.append(icon(ico));
    if (cls.includes("bl-cog")) b.setAttribute("aria-label", label);
    b.append(el("span", "", label));
    b.onclick = click;
    return b;
  }
  function theme() {
    let pref = "dark";
    try {
      pref = localStorage.getItem("bobLostStudioTheme") || pref;
    } catch {}
    root.dataset.studioTheme = pref === "light" ? "light" : "dark";
  }
  theme();
  function toggle() {
    const ctl = id("studioThemeToggle");
    if (ctl) ctl.click();
    else {
      root.dataset.studioTheme =
        root.dataset.studioTheme === "light" ? "dark" : "light";
      try {
        localStorage.setItem("bobLostStudioTheme", root.dataset.studioTheme);
      } catch {}
    }
    updateTheme();
  }
  function updateTheme() {
    const light = root.dataset.studioTheme === "light";
    for (const b of document.querySelectorAll(".bl-theme")) {
      b.replaceChildren(icon(light ? "Moon" : "Sun"));
      b.setAttribute("aria-label", light ? "Tema escuro" : "Tema claro");
    }
    document
      .querySelector('meta[name="theme-color"]')
      ?.setAttribute("content", light ? "#f4f6f7" : "#121415");
  }
  const titles = {
    overview: ["Início", "House"],
    scenes: ["Cenas", "Layers"],
    editor: ["Editor de cenas", "PencilRuler"],
    overlays: ["Overlays", "PanelsTopLeft"],
    audio: ["Áudio", "SlidersHorizontal"],
    clips: ["Clips", "Clapperboard"],
    modcenter: ["MOD Center", "ShieldCheck"],
    links: ["Conexões", "Plug"],
    deck: ["Deck + Chat", "LayoutGrid"],
    transitions: ["Transições", "Blend"],
    settings: ["Ajustes", "Settings"],
    profile: ["Meu perfil", "Lock"],
    privacy: ["Privacidade", "Lock"],
    bugs: ["Reportar bug", "Bug"],
    support: ["Central de suporte", "CircleHelp"],
    about: ["Sobre", "Info"],
    library: ["Biblioteca", "Library"],
    live: ["Transmissão e gravação", "Radio"],
    tutorials: ["Central de Ajuda", "BookOpen"],
  };
  if (screen !== "studio") {
    document.addEventListener("DOMContentLoaded", () => {
      if (["login", "support", "privacy", "welcome"].includes(screen)) {
        const bar = el("div", "bl-tools");
        if (screen !== "login")
          bar.append(
            btn("Voltar", "ArrowLeft", () => {
              if (document.referrer.startsWith(location.origin + "/"))
                history.back();
              else location.assign("/");
            }),
          );
        bar.append(btn("Tema", null, toggle, "bl-theme"));
        const host = document.querySelector("main") || document.body;
        host.prepend(bar);
        if (screen === "support") {
          const report = location.hash === "#report";
          const panels = host.querySelectorAll(".panel");
          const sw = el("div", "bl-tools bl-support-tabs");
          const show = (i) => {
            panels.forEach((p, k) => {
              p.hidden = k !== i;
            });
            [...sw.children].forEach((b, k) =>
              { b.classList.toggle("selected", k === i); b.setAttribute("aria-pressed",String(k===i)); },
            );
          };
          if (panels.length === 2) {
            sw.append(
              btn("Reportar bug", "Bug", () => show(0)),
              btn("Meus chamados", "MessagesSquare", () => show(1)),
            );
            panels[0].before(sw);
            show(report ? 0 : 1);

          }
        }
      }
      updateTheme();
    });
    return;
  }
  let api,
    dialog,
    grid,
    allScenes,
    signature,
    links,
    originals = [],
    current = "overview";
  function edit(scene) {
    const url = new URL("/scene-editor.html", location.origin);
    url.searchParams.set("room", api.key);
    if (scene != null) url.searchParams.set("scene", scene);
    location.assign(url.href);
  }
  function go(k) {
    if (dialog?.open) dialog.close();
    api.closeStudioMenu();
    if (k === "editor") return edit();
    if (["privacy", "bugs", "support"].includes(k)) {
      location.assign(
        { privacy: "/privacy", bugs: "/support#report", support: "/support" }[
          k
        ],
      );
      return;
    }
    if (k === "live" && !api.pages.live) {
      showNotice();
      return;
    }
    api.navigateDashboard(k);
    if (k === "modcenter") {
      resetChat();
      api.modCenterWorkspace.activateView?.("live", false);
    }
  }
  function showNotice() {
    const n = el("dialog", "bl-sheet");
    n.append(
      el("h2", "", "Transmissão e gravação"),
      el(
        "p",
        "",
        "O servidor não habilitou o módulo nativo nesta sessão. Verifique o acesso no aplicativo Android.",
      ),
      btn("Voltar", "X", () => n.close()),
    );
    document.body.append(n);
    n.onclose = () => n.remove();
    n.showModal();
  }
  const action = (k, cls = "", short) =>
    btn(short || titles[k][0], titles[k][1], () => go(k), cls);
  let accountProfile=null;
  let homeSignature="",homePoll=null,homeAbort=null,homeBusy=false,homeGeneration=0;
  const connectionState={twitch:"verificando",youtube:"verificando",kick:"verificando"};
  function connection(platform,status){
    if(!Object.prototype.hasOwnProperty.call(connectionState,platform))return;
    connectionState[platform]=status;
    accountProfile?.updateConnections();
    const node=id("homeConnection-"+platform);
    if(!node)return;
    node.dataset.connection=status;
    node.querySelector("small").textContent=status;
  }
  function dashboardScenes(state){
    if(!state?.scenes)return;
    const scene=state.scenes.find(x=>x.id===state.currentScene);
    const box=id("homeSceneChips"),current=id("homeActiveScene"),aspect=id("homeSceneAspect");
    if(!box||!current||!aspect)return;
    current.textContent=scene?.name||"Nenhuma cena";
    aspect.textContent=scene?(scene.orientation==="portrait"?"Composição 9:16":"Composição 16:9"):"Crie uma cena para começar.";
    const signature=JSON.stringify([state.currentScene,state.scenes.map(x=>[x.id,x.name])]);
    if(signature===homeSignature)return;
    homeSignature=signature;box.replaceChildren();
    for(const scene of state.scenes){
      const chip=btn(scene.name,null,()=>api.switchScene(scene.id),"bl-home-chip");
      chip.dataset.homeScene=scene.id;chip.setAttribute("aria-pressed",String(scene.id===state.currentScene));
      chip.classList.toggle("selected",scene.id===state.currentScene);box.append(chip);
    }
  }
  function showHomeProduction(snapshot){
    const set=(name,value)=>{const n=id(name);if(n&&n.textContent!==value)n.textContent=value;};
    const record=snapshot?.state==="recording"||snapshot?.homeRecording===true,live=snapshot?.live===true||["live","starting","adjusting","reconnecting","stopping"].includes(snapshot?.state);
    const both=live&&["starting","recording"].includes(snapshot?.liveRecordingState);
    const label=both?"AO VIVO + GRAVANDO":record?(snapshot?.state==="stopping"?"SALVANDO GRAVAÇÃO":"GRAVANDO"):live?({live:"AO VIVO",starting:"PREPARANDO",adjusting:"AJUSTANDO",reconnecting:"RECONECTANDO",stopping:"ENCERRANDO"}[snapshot.state]||"AO VIVO"):snapshot?.state==="idle"||snapshot?.state==="stopped"?"SEM TRANSMISSÃO":"STATUS NÃO CONFIRMADO";
    const status=id("homeProductionStatus");if(status)status.dataset.active=String(record||live);
    set("homeProductionStatus",label);
    const config=window.BobLiveUI?.dashboardConfiguration?.();
    const quality=typeof snapshot?.quality==="string"&&snapshot.quality?snapshot.quality:config?.quality||"";
    const res=quality.match(/(?:\d{3,4}p|\d{3,4}[×x]\d{3,4})/i)?.[0];
    const fps=quality.match(/(?:p|\s)(\d{2})\s*(?:fps)?/i)?.[1];
    set("homeResolution",res||"—");set("homeFps",fps||"—");
    const bit=Number(snapshot?.bitrate);
    set("homeBitrate",Number.isFinite(bit)&&bit>0?Math.round(bit/1000)+" kbps":"—");
    const outputNames={twitch:"Twitch",youtube:"YouTube",kick:"Kick",custom:"RTMP personalizado"};
    const outputKeys=snapshot?.outputs&&typeof snapshot.outputs==="object"?Object.keys(snapshot.outputs).map(key=>outputNames[key]).filter(Boolean):[];
    const destinationNames=outputKeys.length?outputKeys:config?.destinations||[];set("homeDestinations",destinationNames.length?destinationNames.join(" · "):"Não confirmado");
    set("homeProductionNote",snapshot?.source==="local"||snapshot?.homeLocal?"Estado do encoder deste dispositivo.":"Estado da sessão da conta; confirme o transmissor quando indisponível.");
  }
  const homeVisible=()=>current==="overview"&&!document.hidden;
  async function pollHome(){
    if(!api?.pages.live||!homeVisible()||homeBusy)return;
    homeBusy=true;const revision=homeGeneration;const ctrl=new AbortController();homeAbort=ctrl;
    const timeout=setTimeout(()=>ctrl.abort(),7000);
    try{
      let result=null;
      const plugin=window.Capacitor?.Plugins?.BobLive;
      if(plugin?.getStatus){
        try{const local=await Promise.race([plugin.getStatus(),new Promise(resolve=>ctrl.signal.addEventListener("abort",()=>resolve(null),{once:true}))]);if(local&&local.state!=="idle")result={...local,homeLocal:true};}catch{}
      }
      const status=async path=>{const r=await fetch(path,{credentials:"same-origin",cache:"no-store",signal:ctrl.signal});if(!r.ok)return null;return r.json();};
      if(!result&&!ctrl.signal.aborted){
        const remote=await status("/api/live/status");
        if(remote?.live===true)result=remote;
        else {const recording=await status("/api/live/recording/status");result=["recording","stopping"].includes(recording?.state)?{...recording,homeRecording:true}:remote;}
      }
      if(revision===homeGeneration&&homeVisible()&&!ctrl.signal.aborted)showHomeProduction(result);
    }catch{if(revision===homeGeneration&&homeVisible())showHomeProduction(null);}
    finally{clearTimeout(timeout);homeBusy=false;if(homeAbort===ctrl)homeAbort=null;if(revision!==homeGeneration&&homeVisible())void pollHome();}
  }
  function syncHomePolling(){
    clearInterval(homePoll);homePoll=null;homeGeneration++;homeAbort?.abort();
    if(homeVisible()&&api?.pages.live){void pollHome();homePoll=setInterval(pollHome,15000);}
  }
  function gallery(state) {
    if(!state)return;
    dashboardScenes(state);
    if (!allScenes || !state.scenes || !window.BobLostStudioCore || current!=="scenes") return;
    const items = state.scenes.map((s) => [
      s,
      window.BobLostStudioCore.visibleCompositionLayers(state, s.id)
        .slice(0, 10),
    ]);
    const sig = JSON.stringify([current,state.currentScene,items]);
    if (sig === signature) return;
    signature = sig;
    for (const [target, list] of [
      [allScenes,items],
    ]) {
      target.replaceChildren();
      if (!list.length)
        target.append(el("p", "", "Crie sua primeira cena para começar."));
      for (const [s, layers] of list) {
        const b = btn(
          s.name,
          null,
          () => edit(s.id),
          "bl-thumb" + (s.id === state.currentScene ? " selected" : ""),
        );
        b.dataset.sceneCard=s.id;
        b.setAttribute("aria-label","Editar "+s.name+" sem trocar a cena ao vivo");
        const thumb = el("div", "bl-image");
        if (s.orientation === "portrait") thumb.classList.add("vertical");
        for (const [i, l] of layers.entries()) {
          const frame = el("div", "studio-preview-layer");
          if(l.type==="image" && current==="scenes" && api.validImageSource(l.src) && !api.isAnimatedGifSource(l.src)){
            const img=el("img");img.loading="lazy";img.alt="";img.referrerPolicy="no-referrer";img.src=l.src;frame.append(img);
          } else if(l.type==="text"){
            frame.textContent=l.text||"";frame.style.color=l.color||"white";
          } else {
            frame.textContent=({image:"Imagem / GIF",camera:"Câmera",iframe:"Web Source",screen:"Captura de tela",countdown:"Contador"})[l.type]||"Fonte";
            frame.classList.add("bl-source-placeholder");
          }
          try {
            window.BobLostSceneOutput?.applyFrame(frame, l, i);
            thumb.append(frame);
          } catch {
            continue;
          }
        }
        if (!layers.length) thumb.append(icon("Layers"));
        b.prepend(thumb);
        target.append(b);
      }
    }
  }
  function identify(name) {
    if (!name || !api) return;
    const parts = String(name).trim().split(/\s+/);
    const h = document.querySelector(".bl-intro h1");
    if (h) h.textContent = "Início";
    const greeting=document.querySelector(".bl-intro small");if(greeting)greeting.textContent="Olá, "+parts.slice(0,2).join(" ").slice(0,32);
    const avatar = document.querySelector(".bl-head .bl-cog");
    if (avatar) {
      avatar.classList.replace("bl-cog", "bl-avatar");
      avatar.textContent = parts
        .slice(0, 2)
        .map((s) => s[0])
        .join("")
        .toUpperCase();
    }
  }
  function resetChat() {
    document
      .querySelector("#page-modcenter .bl-chat-only")
      ?.classList.remove("bl-chat-only");
  }
  function enter(k) {
    resetChat();

    if (!api) return;
    if(current==="profile"&&k!=="profile")accountProfile?.leave();
    current = k;
    if(k==="profile")accountProfile?.enter();
    root.dataset.blPage = k;
    syncHomePolling();
    for (const [route, node, anchor] of originals) {
      if (route === k) api.pages[k].append(node);
      else if (route!=="transitions"&&node.parentNode === api.pages[route]) anchor.after(node);
    }
    if (k === "library") api.refreshLibrary();
    for (const b of document.querySelectorAll("[data-bl-target]"))
      { b.classList.toggle("selected", b.dataset.blTarget === k); b.setAttribute("aria-current",b.dataset.blTarget===k?"page":"false"); }
    if (k !== "deck") {
      window.scrollTo(0, 0);
      id("dashboardPages")?.scrollTo?.(0, 0);
    }
  }
  function mount(a) {
    if (api) return;
    api = a;
    const { pages, makePage } = api,
      studio = id("studio"),
      home = pages.overview;
    for (const [route, node, desc] of [
      [
        "transitions",
        a.transitionSettings,
        "Ajuste o stinger, o áudio e o ponto de corte.",
      ],
      ["library", a.libraryPanel, "Arquivos da sua conta."],
    ]) {
      if (!node) continue;
      pages[route] = makePage(route, titles[route][0], desc);
      const anchor = document.createComment(route);
      node.before(anchor);
      if(route==="transitions")pages[route].append(node);
      originals.push([route, node, anchor]);
    }
    if(window.BLSAccountProfile){
      pages.profile=makePage("profile","Meu perfil","Informações da sua conta e direitos de privacidade.");
      accountProfile=window.BLSAccountProfile.mount(pages.profile,go,()=>({...connectionState}),()=>{go("modcenter");document.querySelector('[data-bl-mod-tab="settings"]')?.click();});
    }
    const top = el("header", "bl-head");
    const profileButton=accountProfile?btn("Meu perfil","Lock",()=>go("profile"),"bl-cog"):btn("Ajustes","Settings",()=>go("settings"),"bl-cog");
    if(accountProfile)profileButton.id="studioProfileOpen";
    top.append(
      btn("Bob Lost Studio", "AudioLines", () => go("overview"), "bl-brand"),
      btn("Tema", null, toggle, "bl-theme"),
      profileButton,
    );
    studio.prepend(top);
    // The ZIP owns navigation: never surface a second legacy hamburger.
    id("studioHamburgerButton")?.style.setProperty("display","none","important");
    dialog = el("dialog", "bl-sheet");dialog.id="zipMenuDrawer";dialog.setAttribute("aria-label","Todas as áreas do Studio");
    dialog.addEventListener("keydown", e=>{if(e.key==="Escape")e.stopPropagation();});
    dialog.addEventListener("close",()=>id("zipMenuButton")?.focus({preventScroll:true}));
    const bar = el("div", "bl-row bl-menu-header");
    const brand=el("div","bl-menu-brand");
    brand.append(icon("AudioLines"));
    const heading=el("div","bl-menu-title");
    heading.append(el("h2","","Bob Lost Studio"),el("p","","Seu espaço de produção"));
    brand.append(heading);
    bar.append(brand,btn("Fechar menu do Studio", "X", () => dialog.close(), "bl-cog"));
    bar.querySelector("button").autofocus=true;
    dialog.append(bar);
    const groups=el("div","bl-menu-groups");
    for(const [group,keys] of [
      ["Produção",["overview","live","deck","scenes","audio"]],
      ["Conteúdo",["overlays","library","clips"]],
      ["Comunidade",["modcenter","links"]],
      ["Configurações e ajuda",["settings","tutorials","bugs","support","privacy","about"]],
    ]){
      const section=el("section","bl-menu-group");
      const label=el("h3","bl-menu-category",group);
      label.id="zip-menu-"+keys[0];section.setAttribute("aria-labelledby",label.id);
      section.append(label);
      const items=el("div","bl-menu-items");
      for(const k of keys){
        const b=action(k,"bl-menu-item",k==="support"?"Meus chamados":undefined);
        b.dataset.blTarget=k;b.dataset.page=k;
        const arrow=el("span","bl-menu-chevron","›");arrow.setAttribute("aria-hidden","true");b.append(arrow);
        if(current===k){b.classList.add("selected");b.setAttribute("aria-current","page");}
        items.append(b);
      }
      section.append(items);groups.append(section);
    }
    dialog.append(groups);
    const compactMod=el("section","bl-compact-mod");
    compactMod.append(el("h3","","MOD Center"));
    for(const [key,label] of [["live","Prévia / Chat"],["chat","Chat"],["channels","Canais"],["events","Eventos"],["moderation","Moderação"],["settings","Configurações"],["connections","Conexões"],["about","Sobre"]]){
      compactMod.append(btn(label,null,()=>{go("modcenter");document.querySelector('.bl-tabs [data-bl-mod-tab="'+key+'"]')?.click();}));
    }
    groups.before(compactMod);
    dialog.append(
      btn("Sair da conta", "LogOut", () => {
        const logout = [
          ...document.querySelectorAll(
            ".top-actions button,.production-workspace-tools button",
          ),
        ].find((b) => b.textContent.trim() === "SAIR");
        if (logout) {
          dialog.close();
          logout.click();
        } else {
          const warning = el("p", "", "Aguarde o carregamento da sessão.");
          dialog.append(warning);
          setTimeout(() => warning.remove(), 3000);
        }
      },"bl-menu-logout"),
    );
    document.body.append(dialog);
    const nav = el("nav", "bl-foot");nav.id="studioBottomNav";
    nav.setAttribute("aria-label", "Navegação principal");
    for (const [k, label] of [
      ["overview", "Início"],
      ["deck", "Deck"],
      ["live", "Live Stream"],
      ["modcenter", "MOD"],
    ]) {
      const b = action(k, "", label);
      b.dataset.blTarget = k;b.dataset.blNav=k;nav.append(b);
    }
    const menu=btn("Menu","Menu",()=>dialog.showModal());menu.id="zipMenuButton";menu.dataset.blNav="menu";menu.setAttribute("aria-controls","zipMenuDrawer");nav.append(menu);
    studio.append(nav);
    const intro=el("div","bl-row bl-intro"),title=el("div");
    title.append(el("small","","Seu estúdio"),el("h1","","Início"),el("p","bl-dash-muted","Organize e acompanhe sua produção."));
    const liveStatus=el("span","bl-dash-badge","STATUS NÃO CONFIRMADO");liveStatus.id="homeProductionStatus";
    intro.append(title,liveStatus);
    const card=(heading,control)=>{const c=el("section","bl-dash-card"),header=el("div","bl-row bl-dash-heading");header.append(el("h2","",heading));if(control)header.append(control);c.append(header);return c;};
    const activeCard=card("Cena ativa",action("scenes","bl-home-chip","Gerenciar cenas"));
    const sceneSummary=el("div","bl-dash-scene"),sceneCopy=el("div");
    const activeName=el("strong","","Aguardando cenas…");activeName.id="homeActiveScene";
    const aspect=el("small","");aspect.id="homeSceneAspect";sceneCopy.append(activeName,aspect);sceneSummary.append(icon("Layers"),sceneCopy);
    const chips=el("div","bl-dash-chips");chips.id="homeSceneChips";chips.setAttribute("aria-label","Trocar cena ativa");
    const newScene=btn("Nova cena","Plus",()=>{go("scenes");id("newScene").click();},"bl-home-chip");newScene.id="homeNewScene";
    activeCard.append(sceneSummary,chips,newScene);
    const production=card("Transmissão e gravação",action("live","bl-home-chip","Abrir central"));
    const stats=el("div","bl-dash-stats");
    for(const [label,key] of [["Resolução","homeResolution"],["FPS","homeFps"],["Bitrate","homeBitrate"]]){
      const bit=el("div");const value=el("strong","","—");value.id=key;bit.append(el("small","",label),value);stats.append(bit);
    }
    const note=el("p","bl-dash-muted","Informações disponíveis quando o encoder confirmar o estado.");note.id="homeProductionNote";const destinationsRow=el("div","bl-dash-destinations");const destinationsValue=el("strong","","Não confirmado");destinationsValue.id="homeDestinations";destinationsRow.append(el("small","","Destinos"),destinationsValue);production.append(stats,destinationsRow,note);
    const quick=card("Comece por aqui"),quickGrid=el("div","bl-dash-quick");
    const shortcut=(label,description,ico,click)=>{const b=el("button","bl-dash-quick-btn");b.type="button";const copy=el("span");copy.append(el("strong","",label),el("small","",description));b.append(icon(ico),copy);b.onclick=click;return b;};
    const openMode=mode=>{go("live");if(!api.pages.live)return;const control=id(mode==="record"?"blsRecordFab":"blsLiveFab");if(control&&!control.classList.contains("hidden"))control.click();};
    quickGrid.append(shortcut("Transmitir ao vivo","Destinos e configurações","Radio",()=>openMode("live")),shortcut("Gravar vídeo","Sem precisar abrir live","Clapperboard",()=>openMode("record")),shortcut("Cenas e overlays","Composição e fontes","Layers",()=>go("scenes")),shortcut("Mixer de áudio","Entradas e volumes","SlidersHorizontal",()=>go("audio")));
    [...quickGrid.children].forEach((button,i)=>button.dataset.quick=["live","record","scenes","audio"][i]);
    quick.append(quickGrid);
    const linksCard=card("Conexões",action("links","bl-home-chip","Gerenciar")),platforms=el("div","bl-dash-platforms");
    for(const [platform,label] of [["twitch","Twitch"],["youtube","YouTube"],["kick","Kick"]]){
      const node=el("div","bl-dash-platform");node.id="homeConnection-"+platform;
      node.append(el("i","",label[0]),el("strong","",label),el("small","","verificando"));platforms.append(node);
    }
    linksCard.append(platforms,el("p","bl-dash-muted","Estado das autorizações da sua conta."));
    const dash=el("div","bl-home bl-status-home"),columns=el("div","bl-dash-columns"),left=el("div"),right=el("div");
    left.append(activeCard,production);right.append(quick,linksCard);columns.append(left,right);dash.append(intro,columns);
    home.prepend(dash);
    for(const [platform,platformId] of [["twitch","nativeTwitchStatus"],["youtube","nativeYouTubeStatus"],["kick","nativeKickStatus"]])connection(platform,id(platformId)?.dataset.connectionSummary||connectionState[platform]);
    document.addEventListener("visibilitychange",syncHomePolling);
    window.addEventListener("bls-native-live-active",()=>{if(homeVisible())void pollHome();});
    window.addEventListener("pagehide",()=>{clearInterval(homePoll);homeAbort?.abort();});
    window.addEventListener("pageshow",syncHomePolling);
    allScenes = el("div", "bl-grid");
    const scenesBox = el("div", "bl-stack");
    scenesBox.append(
      el("h3", "", "Editar sem trocar a cena ao vivo"),
      allScenes,
    );
    pages.scenes.querySelector(".dashboard-heading")?.after(scenesBox);
    for (const [parent, child] of [
      ["overlays", "library"],
      ["about", "tutorials"],
    ]) {
      pages[parent]
        ?.querySelector(".dashboard-heading")
        ?.after(action(child, "bl-inline"));
    }
    const sceneTools=el("section","panel bl-settings-links");
    sceneTools.append(el("h3","","Editor de cenas"));
    const sceneToolCopy=el("p","bl-dash-muted","Edite fontes, camadas e transições da produção.");
    sceneTools.append(sceneToolCopy,action("editor","bl-inline","Abrir editor de cenas"));
    pages.scenes.querySelector(".dashboard-heading")?.after(sceneTools);
    if(pages.transitions){
      const back=btn("Voltar ao editor de cenas","ArrowLeft",()=>{
        const choice=new URLSearchParams(location.search).get("scene");
        const available=api.getState()?.scenes;
        edit(choice&&(!available||available.some(scene=>scene.id===choice))?choice:undefined);
      },"bl-inline");
      pages.transitions.querySelector(".dashboard-heading")?.after(back);
    }
    const settingsLinks=el("section","panel bl-settings-links");
    settingsLinks.append(el("h3","","Preferências e suporte"));
    const settingsLinksGrid=el("div","bl-settings-links-grid");
    for(const route of ["tutorials","privacy","support"]){
      settingsLinksGrid.append(action(route,"bl-inline",route==="support"?"Meus chamados":undefined));
    }
    settingsLinks.append(settingsLinksGrid);pages.settings.querySelector(".dashboard-heading")?.after(settingsLinks);
    const settings = el("section", "panel bl-row");
    settings.append(
      el("h3", "", "Aparência"),
      btn("Alternar tema", "SunMoon", toggle),
    );
    pages.settings.prepend(settings);
    if(accountProfile){const shortcut=action("profile","bl-inline");shortcut.id="settingsProfileOpen";pages.settings.prepend(shortcut);}
    const syncStatus = () => {
      const connection = id("connection");
      if (connection) settings.after(connection);
    };
    if (document.readyState === "loading")
      document.addEventListener("DOMContentLoaded", syncStatus, { once: true });
    else syncStatus();

    const tabs = el("div", "bl-tabs");
    const mod = pages.modcenter.querySelector(".modcenter-module");
    if (mod) {
      tabs.append(btn("Menu", "Menu", () => dialog.showModal()));
      for (const [key, label] of Object.entries({
        live: "Prévia / Chat",
        chat: "Chat",
        channels: "Canais",
        events: "Eventos",
        moderation: "Moderação",
        settings: "Configurações",
        connections: "Conexões",
        about: "Sobre",
      })) {
        const b = btn(label, null, () => {
          resetChat();
          a.modCenterWorkspace.activateView(key === "chat" ? "live" : key,false);
          mod
            .querySelector('[data-mod-panel="live"]')
            ?.classList.toggle("bl-chat-only", key === "chat");
          sync();
        });
        b.dataset.tab = key;b.dataset.blModTab=key;
        tabs.append(b);
      }
      tabs.append(
        btn("Atualizar", "RefreshCw", () => id("modCenterRefreshTop")?.click()),
      );
      const sync = () => {
        for (const b of tabs.querySelectorAll("[data-tab]"))
          b.classList.toggle(
            "selected",
            b.dataset.tab ===
              (mod.querySelector(".bl-chat-only")
                ? "chat"
                : mod.dataset.activeModView || "live"),
          );
      };
      new MutationObserver(sync).observe(mod, {
        attributes: true,
        attributeFilter: ["data-active-mod-view"],
      });
      sync();
      mod.before(tabs);
    }
    if (pages.live) {
      const live=pages.live,setup=id("nativeLiveSetup"),preview=id("liveCompositionPreview")?.closest(".panel"),remote=id("liveRemoteControls");
      const strip = el("div", "bl-tabs");
      strip.append(action("audio"), action("links"), action("scenes"));
      const columns=el("div","bl-live-columns"),left=el("div","bl-live-monitor-column"),right=el("div","bl-live-configuration-column");
      if(preview)left.append(preview);
      if(setup)right.append(setup);
      if(remote)right.append(remote);
      left.append(strip);columns.append(left,right);live.append(columns);
    }
    for (const [k, v] of Object.entries(pages)) {
      const h = v.querySelector(".dashboard-heading h2");
      if (h && titles[k]) h.textContent = titles[k][0];
    }
    updateTheme();
    new MutationObserver(updateTheme).observe(root, {
      attributes: true,
      attributeFilter: ["data-studio-theme"],
    });
    enter(
      Object.keys(pages).find((k) => !pages[k].classList.contains("hidden")) ||
        "overview",
    );
    const initialArea=new URLSearchParams(location.search).get("area");
    if(initialArea==="transitions"||initialArea==="scenes")a.navigateDashboard(initialArea);
    gallery(a.getState());
    a.updateHomeCompositionPreview();
  }
  function ownerSupport(original){
    if(!dialog || dialog.querySelector("[data-zip-owner-support]"))return;
    const b=btn("Suporte administrativo","CircleHelp",()=>{dialog.close();original.click();});
    b.dataset.zipOwnerSupport="1";dialog.append(b);
  }
  window.BLSInterface = { mount, scenes: gallery, enter, identify,ownerSupport,connection };
})();
