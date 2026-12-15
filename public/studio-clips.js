(function installBobLostStudioClips(global) {
  "use strict";
  function createWorkspace(makePage) {
    const page=makePage("clips","CLIPS","Central de criação e gerenciamento de clips.");
    page.classList.add("module-dashboard-page","clips-dashboard-page");
    const shell=document.createElement("div");shell.className="module-dashboard clips-module";
    shell.innerHTML='<aside class="module-sidebar" aria-label="Menu CLIPS"><div class="module-sidebar-heading"><span class="module-mark clips-mark">CL</span><div><b>BOB LOST CLIPS</b><small>CREATOR TOOLS</small></div></div><div class="module-sidebar-label">BIBLIOTECA</div><nav class="module-sidebar-nav"><button type="button" class="module-side-link active" data-clips-view="create"><span>＋</span><span>Criar clip</span></button><button type="button" class="module-side-link" data-clips-view="history"><span>▤</span><span>Histórico de clips</span></button></nav><div class="module-sidebar-foot"><span class="module-status-dot"></span> SERVIÇO DE CLIPS</div></aside><div class="module-main"><header class="module-main-header"><div><span class="module-kicker">BOB LOST STUDIO / CLIPS</span><h2 id="clipsModuleTitle">Criar clip</h2><p id="clipsModuleDescription">Capture um momento da transmissão e acompanhe o processamento.</p></div><button type="button" class="secondary module-refresh" id="refreshClipHistory">↻ Atualizar</button></header><section class="module-view" data-clips-panel="create"><article class="module-feature-card clips-create-card"><div class="module-feature-icon">✂</div><div><span class="module-kicker">TWITCH CLIP CREATOR</span><h3>Transforme o momento em clip</h3><p>Solicite um clip da transmissão vinculada à sua conta Twitch. Acompanhe o processamento no histórico.</p><button type="button" id="createClipFromPage">＋ Criar clip agora</button></div></article><div id="clipsWorkspaceStatus" class="module-status-line" role="status" aria-live="polite">Pronto para criar clips.</div></section><section class="module-view hidden" data-clips-panel="history"><div class="module-section-heading"><div><span class="module-kicker">SEUS REGISTROS</span><h3>Histórico de clips</h3><p>Clips registrados e estado de disponibilidade na Twitch.</p></div></div><div id="clipsWorkspaceStatusHistory" class="module-status-line" role="status" aria-live="polite">O histórico será carregado ao abrir esta aba.</div><div id="clipsHistoryList" class="clips-history-list"></div></section></div></div>';
    page.appendChild(shell);
    const status=shell.querySelector("#clipsWorkspaceStatus"),historyStatus=shell.querySelector("#clipsWorkspaceStatusHistory"),historyList=shell.querySelector("#clipsHistoryList"),refreshButton=shell.querySelector("#refreshClipHistory"),createButton=shell.querySelector("#createClipFromPage");
    const title=shell.querySelector("#clipsModuleTitle"),description=shell.querySelector("#clipsModuleDescription");
    const views={create:["Criar clip","Capture um momento da transmissão e acompanhe o processamento."],history:["Histórico de clips","Consulte seus clips registrados e verifique a disponibilidade."]};
    function showView(name){
      shell.querySelectorAll("[data-clips-panel]").forEach(el=>el.classList.toggle("hidden",el.dataset.clipsPanel!==name));
      shell.querySelectorAll("[data-clips-view]").forEach(el=>el.classList.toggle("active",el.dataset.clipsView===name));
      title.textContent=views[name][0];description.textContent=views[name][1];
      if(name==="history")void loadHistory();
    }
    shell.querySelectorAll("[data-clips-view]").forEach(button=>button.addEventListener("click",()=>showView(button.dataset.clipsView)));
    function renderHistory(clips){
      historyList.replaceChildren();
      if(!clips.length){const empty=document.createElement("div");empty.className="module-empty-state";empty.innerHTML="<strong>Nenhum clip por aqui ainda</strong><p>Quando você criar clips, eles aparecerão nesta biblioteca.</p>";historyList.appendChild(empty);return;}
      clips.forEach(clip=>{
        const id=String(clip.twitch_clip_id||"");if(!/^[A-Za-z0-9_-]{1,128}$/.test(id))return;
        const card=document.createElement("article");card.className="clip-history-item";
        const info=document.createElement("div");info.className="clip-history-info";
        const heading=document.createElement("strong");heading.textContent=clip.display_name||id;
        const meta=document.createElement("p");meta.className="small";meta.textContent=clip.created_at?new Date(clip.created_at).toLocaleString("pt-BR"):"Data não informada";info.append(heading,meta);
        const actions=document.createElement("div");actions.className="clip-history-actions";
        const open=document.createElement("a");open.className="secondary";open.href="https://clips.twitch.tv/"+encodeURIComponent(id);open.target="_blank";open.rel="noopener noreferrer";open.textContent="Abrir clip";actions.appendChild(open);
        if(typeof clip.edit_url==="string"){try{const u=new URL(clip.edit_url);if(u.protocol==="https:"){const edit=document.createElement("a");edit.className="secondary";edit.href=u.toString();edit.target="_blank";edit.rel="noopener noreferrer";edit.textContent="Editar";actions.appendChild(edit);}}catch{}}
        const clipStatus=document.createElement("span");clipStatus.className="small clip-availability";clipStatus.textContent="Registrado";
        const verify=document.createElement("button");verify.type="button";verify.className="secondary";verify.textContent="Verificar";
        verify.addEventListener("click",async()=>{verify.disabled=true;clipStatus.textContent="Consultando Twitch…";try{const response=await global.fetch("/api/clips/"+encodeURIComponent(id),{credentials:"same-origin",cache:"no-store"});const result=await response.json().catch(()=>({}));if(!response.ok)throw new Error(result.message||"Consulta indisponível.");clipStatus.textContent=result.ready?"Clip disponível na Twitch.":"A Twitch ainda está processando o clip.";}catch(error){clipStatus.textContent=error.message||"Não foi possível consultar o clip.";}finally{verify.disabled=false;}});
        actions.append(verify,clipStatus);card.append(info,actions);historyList.appendChild(card);
      });
    }
    async function loadHistory(){
      refreshButton.disabled=true;historyStatus.textContent="Carregando histórico de clips…";
      try{const response=await global.fetch("/api/clips/history",{credentials:"same-origin",cache:"no-store"});const data=await response.json().catch(()=>({}));if(!response.ok)throw new Error(data.message||"Não foi possível carregar o histórico.");renderHistory(Array.isArray(data.clips)?data.clips:[]);historyStatus.textContent="Histórico atualizado. Os clips pertencem à conta vinculada a esta conexão.";}
      catch(error){historyList.replaceChildren();historyStatus.textContent=error.message||"Não foi possível carregar o histórico. Configure sua chave na aba Conexões.";}
      finally{refreshButton.disabled=false;}
    }
    refreshButton.addEventListener("click",()=>void loadHistory());
    createButton.addEventListener("click",async()=>{createButton.disabled=true;status.textContent="Solicitando clip à Twitch…";try{const response=await global.fetch("/api/clip",{method:"POST",credentials:"same-origin",headers:{"Accept":"application/json"}});const data=await response.json().catch(()=>({}));if(!response.ok||!data.ok)throw new Error(data.message||"Não foi possível solicitar o clip.");status.textContent=(data.status==="processing"?"Clip solicitado. A Twitch está preparando o vídeo. ":"Clip criado. ")+(data.clipUrl||"");await loadHistory();}catch(error){status.textContent=error.message||"Falha ao solicitar clip.";}finally{createButton.disabled=false;}});
    showView("create");
    return Object.freeze({page,loadHistory,showView});
  }
  global.BobLostStudioClips=Object.freeze({createWorkspace});
})(window);
