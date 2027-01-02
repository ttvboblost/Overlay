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
          const sw = el("div", "bl-tools");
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
  function gallery(state) {
    if (!grid || !state?.scenes || !window.BobLostStudioCore || !["overview","scenes"].includes(current)) return;
    const items = state.scenes.map((s) => [
      s,
      window.BobLostStudioCore.visibleCompositionLayers(state, s.id)
        .slice(0, 10),
    ]);
    const sig = JSON.stringify([current,state.currentScene,items]);
    if (sig === signature) return;
    signature = sig;
    for (const [target, list] of [
      current === "overview" ? [grid, items.slice(0,4)] : [allScenes,items],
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
    if (h) h.textContent = "Olá, " + parts.slice(0, 2).join(" ").slice(0, 32);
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
    current = k;
    root.dataset.blPage = k;
    for (const [route, node, anchor] of originals) {
      if (route === k) api.pages[k].append(node);
      else if (node.parentNode === api.pages[route]) anchor.after(node);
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
      originals.push([route, node, anchor]);
    }
    const top = el("header", "bl-head");
    top.append(
      btn("Bob Lost Studio", "AudioLines", () => go("overview"), "bl-brand"),
      btn("Tema", null, toggle, "bl-theme"),
      btn("Ajustes", "Settings", () => go("settings"), "bl-cog"),
    );
    studio.prepend(top);
    // The ZIP owns navigation: never surface a second legacy hamburger.
    id("studioHamburgerButton")?.style.setProperty("display","none","important");
    dialog = el("dialog", "bl-sheet");dialog.id="zipMenuDrawer";dialog.setAttribute("aria-label","Todas as áreas do Studio");
    dialog.addEventListener("keydown", e=>{if(e.key==="Escape")e.stopPropagation();});
    dialog.addEventListener("close",()=>id("zipMenuButton")?.focus({preventScroll:true}));
    const bar = el("div", "bl-row");
    bar.append(
      el("h2", "", "Bob Lost Studio"),
      btn("Fechar menu do Studio", "X", () => dialog.close(), "bl-cog"),
    );
    dialog.append(bar);
    for (const k of [
      "overview",
      "live",
      "scenes",
      "editor",
      "overlays",
      "library",
      "audio",
      "clips",
      "modcenter",
      "links",
      "deck",
      "transitions",
      "settings",
      "privacy",
      "bugs",
      "support",
      "tutorials",
      "about",
    ]) {
      const b = action(k);
      b.dataset.blTarget = k;b.dataset.page=k;
      dialog.append(b);
    }
    const compactMod=el("section","bl-compact-mod");
    compactMod.append(el("h3","","MOD Center"));
    for(const [key,label] of [["live","Prévia / Chat"],["chat","Chat"],["channels","Canais"],["events","Eventos"],["moderation","Moderação"],["settings","Configurações"],["connections","Conexões"],["about","Sobre"]]){
      compactMod.append(btn(label,null,()=>{go("modcenter");document.querySelector('.bl-tabs [data-bl-mod-tab="'+key+'"]')?.click();}));
    }
    dialog.append(compactMod);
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
      }),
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
    const intro = el("div", "bl-row bl-intro"),
      title = el("div");
    title.append(el("small", "", "Seu estúdio"), el("h1", "", "Início"));
    intro.append(
      title,
      btn("Nova cena", "Plus", () => {go("scenes");id("newScene").click();}, "bl-primary"),
    );
    let monitor = home.querySelector(".carbon-home-monitor");
    if (!monitor) {
      monitor = el("section", "carbon-home-monitor");
      const stage = el("div", "studio-live-preview");
      stage.id = "carbonHomePreview";
      const name = el("span");
      name.id = "carbonHomeSceneLabel";
      monitor.append(stage, name);
    }
    const sceneRow = monitor.querySelector(".carbon-scene-row") || monitor;
    const old = monitor.querySelector("[data-console-scenes]");
    if (old) old.hidden = true;
    sceneRow.append(btn("Editar cena", "Pencil", () => edit(), "bl-primary"));
    const quick = el("div", "bl-grid");
    for (const k of ["live", "deck", "modcenter", "audio", "clips"]){
      const control=action(k,"bl-go-"+k);control.dataset.quick=k;quick.append(control);
    }
    const row = el("div", "bl-row");
    row.append(
      el("h2", "", "Minhas cenas"),
      btn("Ver todas", "ArrowRight", () => go("scenes"), "bl-link"),
    );
    grid = el("div", "bl-grid");
    allScenes = el("div", "bl-grid");
    const dash = el("div", "bl-home");
    dash.append(
      intro,
      monitor,
      el("h2", "", "Acesso rápido"),
      quick,
      row,
      grid,
    );
    home.prepend(dash);
    const scenesBox = el("div", "bl-stack");
    scenesBox.append(
      el("h3", "", "Editar sem trocar a cena ao vivo"),
      allScenes,
    );
    pages.scenes.querySelector(".dashboard-heading")?.after(scenesBox);
    for (const [parent, child] of [
      ["overlays", "library"],
      ["settings", "transitions"],
      ["settings", "privacy"],
      ["settings", "support"],
      ["scenes", "editor"],
      ["about", "tutorials"],
    ]) {
      pages[parent]
        ?.querySelector(".dashboard-heading")
        ?.after(action(child, "bl-inline"));
    }
    const settings = el("section", "panel bl-row");
    settings.append(
      el("h3", "", "Aparência"),
      btn("Alternar tema", "SunMoon", toggle),
    );
    pages.settings.prepend(settings);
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
      const strip = el("div", "bl-tabs");
      strip.append(action("audio"), action("links"), action("scenes"));
      pages.live.append(strip);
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
    gallery(a.getState());
    a.updateHomeCompositionPreview();
  }
  function ownerSupport(original){
    if(!dialog || dialog.querySelector("[data-zip-owner-support]"))return;
    const b=btn("Suporte administrativo","CircleHelp",()=>{dialog.close();original.click();});
    b.dataset.zipOwnerSupport="1";dialog.append(b);
  }
  window.BLSInterface = { mount, scenes: gallery, enter, identify,ownerSupport };
})();
