(() => {
  "use strict";
  const bridge = window.Capacitor?.Plugins?.BobLive;
  if (!bridge || window.Capacitor.getPlatform?.() !== "android") return;

  const views = new Set();
  let state, connection, eventRevision = 0;
  function draw({root, select, prefer, status}) {
    if (!state) return;
    root.hidden = false;
    const devices = Array.isArray(state.devices) ? state.devices : [];
    // A placeholder is not a selectable device and never triggers a route change.
    select.replaceChildren(new Option(devices.length ? "Selecione uma entrada" : "Nenhuma entrada disponível", ""));
    select.options[0].disabled = true;
    for (const item of devices) {
      if (Number.isInteger(item.id)) select.add(new Option(item.displayLabel, String(item.id)));
    }
    select.value = state.selectedId == null ? "" : String(state.selectedId);
    select.disabled = !devices.length;
    prefer.checked = state.preferExternal === true;
    const real = state.routedDevice;
    const suggested = devices.find(item => item.id === state.suggestedId);
    status.textContent = real ? "Capturando • " + real.connection + " • " + real.displayLabel :
      state.routeState === "unavailable" ? "Android não confirmou a rota. Microfone em silêncio." :
      state.routeState === "starting" || state.routeState === "waiting" ?
        "Aguardando a entrada selecionada. Microfone em silêncio." :
      state.selectedId == null && suggested ? "Escolha outra entrada. Disponível: " + suggested.displayLabel :
        "Rota ainda não aberta. Inicie a gravação ou a live para confirmar.";
  }

  const update = value => {
    if (!value || !Array.isArray(value.devices)) return;
    state = value;
    for (const view of views) draw(view);
  };

  async function connect() {
    if (!connection) connection = (async () => {
      // Read capabilities first; a Capacitor proxy can expose nonexistent methods on old APKs.
      const caps = await bridge.getCapabilities();
      if (caps?.audioInputManager !== true) return false;
      const revision = eventRevision;
      await bridge.addListener("audioInputsChanged", value => { eventRevision++; update(value); });
      const initial = await bridge.getAudioInputs();
      if (!state || revision === eventRevision) update(initial);
      return true;
    })().catch(() => { connection = undefined; return false; });
    return connection;
  }

  const element = (tag, value) => Object.assign(document.createElement(tag), value);
  window.mountStudioAudioInputs = async host => {
    if (!host || !await connect()) return false;
    const root = element("fieldset", {className:"mic-dynamics studio-native-inputs"});
    const select = element("select", {ariaLabel:"Entrada nativa de áudio"});
    const prefer = element("input", {type:"checkbox"});
    const status = element("p", {className:"small"});
    status.setAttribute("role","status");
    const priority = element("label", {});
    priority.append(prefer, " Priorizar mesa externa (V8)");
    root.append(element("legend", {textContent:"Entrada do Android • Live e Gravação"}), select, priority, status);
    const view = {root, select, prefer, status};
    views.add(view);
    host.prepend(root);
    draw(view);
    const change = async action => {
      try { update(await action()); }
      catch (error) {
        draw(view);
        status.textContent = error?.message || "Não foi possível selecionar a entrada.";
      }
    };
    select.addEventListener("change", () => {
      if (select.value !== "") change(() => bridge.selectAudioInput({id:Number(select.value)}));
    });
    prefer.addEventListener("change", () => change(() => bridge.setPreferExternalAudioInput({enabled:prefer.checked})));
    return true;
  };
})();
