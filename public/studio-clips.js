(function installBobLostStudioClips(global) {
  "use strict";

  function createWorkspace(makePage) {
    const page = makePage("clips", "CLIPS", "Criação, histórico e consulta dos seus clips da Twitch.");
    const clipsPanel = document.createElement("section");
    clipsPanel.className = "panel";
    clipsPanel.innerHTML = '<div class="row" style="justify-content:space-between;align-items:center"><div><h2>CLIPS • BOB LOST CLIPS</h2><p class="small">Crie clips da transmissão e acompanhe o histórico da sua conta Twitch.</p></div><div class="row"><button type="button" id="createClipFromPage">✂ Criar clip agora</button><button type="button" class="secondary" id="refreshClipHistory">Atualizar histórico</button></div></div><p id="clipsWorkspaceStatus" class="small" role="status" aria-live="polite">O histórico será carregado ao abrir esta aba.</p><div id="clipsHistoryList" style="display:grid;gap:10px"></div>';
    page.appendChild(clipsPanel);

    const status = clipsPanel.querySelector("#clipsWorkspaceStatus");
    const historyList = clipsPanel.querySelector("#clipsHistoryList");
    const refreshButton = clipsPanel.querySelector("#refreshClipHistory");
    const createButton = clipsPanel.querySelector("#createClipFromPage");

    function renderHistory(clips) {
      historyList.replaceChildren();
      if (!clips.length) {
        const empty = document.createElement("p");
        empty.className = "small";
        empty.textContent = "Nenhum clip encontrado nesta conta.";
        historyList.appendChild(empty);
        return;
      }
      clips.forEach(clip => {
        const id = String(clip.twitch_clip_id || "");
        if (!/^[A-Za-z0-9_-]{1,128}$/.test(id)) return;
        const card = document.createElement("article");
        card.className = "panel";
        card.style.margin = "0";
        const heading = document.createElement("strong");
        heading.textContent = clip.display_name || id;
        const meta = document.createElement("p");
        meta.className = "small";
        meta.textContent = clip.created_at ? new Date(clip.created_at).toLocaleString("pt-BR") : "Data não informada";
        const actions = document.createElement("div");
        actions.className = "row";
        const open = document.createElement("a");
        open.className = "secondary";
        open.href = "https://clips.twitch.tv/" + encodeURIComponent(id);
        open.target = "_blank";
        open.rel = "noopener noreferrer";
        open.textContent = "Abrir clip";
        actions.appendChild(open);
        if (typeof clip.edit_url === "string") {
          try {
            const editUrl = new URL(clip.edit_url);
            if (editUrl.protocol === "https:") {
              const edit = document.createElement("a");
              edit.className = "secondary";
              edit.href = editUrl.toString();
              edit.target = "_blank";
              edit.rel = "noopener noreferrer";
              edit.textContent = "Editar na Twitch";
              actions.appendChild(edit);
            }
          } catch {}
        }
        const clipStatus = document.createElement("span");
        clipStatus.className = "small";
        clipStatus.textContent = "Registrado";
        const verify = document.createElement("button");
        verify.type = "button";
        verify.className = "secondary";
        verify.textContent = "Verificar disponibilidade";
        verify.addEventListener("click", async () => {
          verify.disabled = true;
          clipStatus.textContent = "Consultando Twitch…";
          try {
            const response = await global.fetch("/api/clips/" + encodeURIComponent(id), { credentials: "same-origin", cache: "no-store" });
            const result = await response.json().catch(() => ({}));
            if (!response.ok) throw new Error(result.message || "Consulta indisponível.");
            clipStatus.textContent = result.ready ? "Clip disponível na Twitch." : "A Twitch ainda está processando o clip.";
          } catch (error) {
            clipStatus.textContent = error.message || "Não foi possível consultar o clip.";
          } finally {
            verify.disabled = false;
          }
        });
        actions.appendChild(verify);
        actions.appendChild(clipStatus);
        card.append(heading, meta, actions);
        historyList.appendChild(card);
      });
    }

    async function loadHistory() {
      refreshButton.disabled = true;
      status.textContent = "Carregando histórico de clips…";
      try {
        const response = await global.fetch("/api/clips/history", { credentials: "same-origin", cache: "no-store" });
        const data = await response.json().catch(() => ({}));
        if (!response.ok) throw new Error(data.message || "Não foi possível carregar o histórico.");
        renderHistory(Array.isArray(data.clips) ? data.clips : []);
        status.textContent = "Histórico atualizado. Os clips pertencem à conta vinculada a esta conexão.";
      } catch (error) {
        historyList.replaceChildren();
        status.textContent = error.message || "Não foi possível carregar o histórico. Configure sua chave na aba Conexões.";
      } finally {
        refreshButton.disabled = false;
      }
    }

    refreshButton.addEventListener("click", () => void loadHistory());
    createButton.addEventListener("click", async () => {
      createButton.disabled = true;
      status.textContent = "Solicitando clip à Twitch…";
      try {
        const response = await global.fetch("/api/clip", { method: "POST", credentials: "same-origin", headers: { "Accept": "application/json" } });
        const data = await response.json().catch(() => ({}));
        if (!response.ok || !data.ok) throw new Error(data.message || "Não foi possível solicitar o clip.");
        status.textContent = (data.status === "processing" ? "Clip solicitado. A Twitch está preparando o vídeo. " : "Clip criado. ") + (data.clipUrl || "");
        await loadHistory();
      } catch (error) {
        status.textContent = error.message || "Falha ao solicitar clip.";
      } finally {
        createButton.disabled = false;
      }
    });

    return Object.freeze({ page, loadHistory });
  }

  global.BobLostStudioClips = Object.freeze({ createWorkspace });
})(window);
