(() => {
  "use strict";
  const bridge = window.Capacitor?.Plugins?.BobLive;
  if (!bridge || window.Capacitor.getPlatform?.() !== "android") return;

  const views = new Set();
  let state, connection, eventRevision = 0, voiceSupported = false, internalSupported = false, level = 0;
  function drawLevel(view) {
    if (view.meter) view.meter.value = level;
  }
  function draw(view) {
    const {root, select, prefer, status, controls, voiceStatus} = view;
    if (!state) return;
    root.hidden = false;
    const devices = Array.isArray(state.devices) ? state.devices : [];
    const internal = internalSupported && Array.isArray(state.internalDevices) ? state.internalDevices : [];
    // A placeholder is not a selectable device and never triggers a route change.
    select.replaceChildren(new Option(devices.length ? "Selecione uma entrada de áudio" : internal.length ? "Nenhuma entrada externa • escolha manualmente" : "Nenhuma entrada externa disponível", ""));
    select.options[0].disabled = true;
    for (const item of devices) {
      if (Number.isInteger(item.id)) select.add(new Option(item.displayLabel, String(item.id)));
    }
    for (const item of internal) {
      if (!Number.isInteger(item.id)) continue;
      const option = new Option("Microfone interno (exige confirmação)", String(item.id));
      option.dataset.internal = "true";
      select.add(option);
    }
    select.value = state.selectedId == null ? "" : String(state.selectedId);
    select.disabled = !devices.length && !internal.length;
    prefer.checked = state.preferExternal === true;
    const real = state.routedDevice;
    const suggested = devices.find(item => item.id === state.suggestedId);
    status.textContent = real ? "Capturando • " + real.connection + " • " + real.displayLabel :
      state.internalSelected === true && state.routeState === "idle" ? "Microfone interno confirmado para a próxima live ou gravação." :
      state.routeState === "unavailable" ? "Android não confirmou a rota. Microfone em silêncio." :
      state.routeState === "starting" || state.routeState === "waiting" ?
        "Aguardando a entrada selecionada. Microfone em silêncio." :
      state.selectedId == null && state.externalOnly === true && !suggested
        ? "O Android ainda não detectou entrada externa. Você pode gravar com o microfone em silêncio." :
      state.selectedId == null && suggested ? "Escolha outra entrada. Disponível: " + suggested.displayLabel :
        "Rota ainda não aberta. Inicie a gravação ou a live para confirmar.";
    const voice = state.voice;
    if (controls && voice) {
      for (const [key, control] of Object.entries(controls)) {
        if (key === "gainPercent") control.value = voice[key];
        else control.checked = voice[key] === true;
      }
      const notes = [];
      for (const [key, supported, active, name] of [
        ["echoCancellation","supportsEcho","activeEcho","Cancelamento de eco"],
        ["noiseSuppression","supportsNoise","activeNoise","Supressão de ruído"],
      ]) {
        controls[key].disabled = !voice[supported];
        if (!voice[supported]) notes.push(name + ": indisponível no Android.");
        else if (voice[key]) notes.push(name + (real ? (voice[active] ? ": ativo." : ": Android não ativou nesta entrada.") : ": será conferido na próxima captura."));
      }
      voiceStatus.textContent = notes.join(" ");
      drawLevel(view);
    }
  }

  const update = value => {
    if (!value || !Array.isArray(value.devices)) return;
    state = value;
    if (Number.isFinite(value.voice?.level)) level = value.voice.level;
    for (const view of views) draw(view);
  };

  async function connect() {
    if (!connection) connection = (async () => {
      // Read capabilities first; a Capacitor proxy can expose nonexistent methods on old APKs.
      const caps = await bridge.getCapabilities();
      if (caps?.audioInputManager !== true) return false;
      voiceSupported = caps.nativeVoiceControls === true;
      internalSupported = caps.manualInternalMic === true;
      if (voiceSupported) await bridge.addListener("nativeMicLevel", value => {
        level = Math.max(0, Math.min(100, Number(value?.level) || 0));
        for (const view of views) drawLevel(view);
      });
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
    priority.append(prefer, " Seleção automática de entrada externa com fio (USB, P2 ou linha)");
    root.append(element("legend", {textContent:"Entrada do Android • Live e Gravação"}), select, priority, status);
    const view = {root, select, prefer, status};
    views.add(view);
    host.prepend(root);
    draw(view);
    const change = async action => {
      try { update(await action()); }
      catch (error) {
        draw(view);
        if (error?.code !== "CANCELLED") status.textContent = error?.message || "Não foi possível selecionar a entrada.";
      }
    };
    if (voiceSupported) {
      const dsp = element("details", {});
      dsp.append(element("summary", {textContent:"Controles do microfone • Live e Gravação"}));
      view.controls = {};
      const fields = [
        ["gainPercent","Ganho do microfone (%)"], ["lowCut","Corte de graves · 80 Hz"],
        ["compressor","Compressor"], ["limiter","Limitador de picos"],
        ["echoCancellation","Cancelamento de eco"], ["noiseSuppression","Supressão de ruído"],
      ];
      for (const [key, name] of fields) {
        const label = element("label", {});
        const numeric = key === "gainPercent";
        const input = element("input", numeric ? {type:"number",min:50,max:400,step:5} : {type:"checkbox"});
        label.append(input, " " + name);
        dsp.append(label);
        view.controls[key] = input;
        input.addEventListener("change", () => change(() =>
          bridge.setNativeVoiceSettings({[key]:numeric ? (input.valueAsNumber || 100) : input.checked})));
      }
      view.voiceStatus = element("p", {className:"small"});
      view.voiceStatus.setAttribute("role","status");
      dsp.append(view.voiceStatus);
      view.meter = element("meter", {min:0,max:100,low:5,high:97,optimum:55,value:0});
      view.meter.setAttribute("aria-label","Nível do microfone nativo");
      root.append(view.meter, dsp);
      draw(view);
    }
    select.addEventListener("change", () => {
      if (select.value === "") return;
      const id = Number(select.value);
      if (select.selectedOptions[0]?.dataset.internal === "true") {
        draw(view); // Do not show internal as selected until Android confirms it.
        change(() => bridge.confirmInternalAudioInput({id}));
      } else {
        change(() => bridge.selectAudioInput({id}));
      }
    });
    prefer.addEventListener("change", () => change(() => bridge.setPreferExternalAudioInput({enabled:prefer.checked})));
    return true;
  };
})();
