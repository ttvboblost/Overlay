(() => {
  "use strict";
  /** @typedef {{x:number,y:number,width:number,height:number,rotation:number,scaleX:number,scaleY:number,keepAspectRatio:boolean,crop:{left:number,right:number,top:number,bottom:number}}} SceneTransform */
  /** @typedef {{id:string,sceneId:string,name:string,type:"image"|"camera"|"iframe"|"text"|"countdown"|"screen",src?:string,text?:string,color?:string,fontSize?:number,visible?:boolean,locked?:boolean,opacity?:number,fit?:"contain"|"cover"|"fill",facingMode?:"user"|"environment",cameraDeviceId?:string,mirror?:boolean,viewportWidth?:number,viewportHeight?:number} & Partial<SceneTransform>} SceneLayer */
  /** @typedef {{id:string,name:string,orientation?:"landscape"|"portrait"}} Scene */
  /** @typedef {{scene:Scene,layers:SceneLayer[]}} SceneSnapshot */
  const $ = id => document.getElementById(id);
  const geom = window.BobLostSceneTransform;
  const room = new URLSearchParams(location.search).get("room") || "boblost-demo";
  const idOK = /^[\w-]{4,80}$/.test(room);
  const copy = value => structuredClone(value);
  const types = {image:"Imagem",camera:"Câmera",iframe:"Web Widget",text:"Texto",countdown:"Contagem",screen:"Captura de tela"};
  const LIMIT = 80;
  let state, sceneId, selected, panel, preview = false, mode = "move", allowRotate = true;
  let statusText = "", deferredState, gesture, orderDrag, leaving = false, galleryPending = false;
  const parts = new Map(), history = new Map(), sourceMessages = new Map(), pointers = new Map();
  const stage = $("stage");
  const active = () => state?.scenes?.find(s => s.id === sceneId);
  const layers = () => (state?.layers?.filter(l => l.sceneId === sceneId) || []).sort((a,b)=>Number(b.type==="screen")-Number(a.type==="screen"));
  const selectionLayer = () => layers().find(l => l.id === selected);
  const logical = () => active()?.orientation === "portrait" ? [1080,1920] : [1920,1080];
  const stack = () => {
    if (!history.has(sceneId)) history.set(sceneId, {past:[],future:[]});
    return history.get(sceneId);
  };
  const basis = () => ({scene:copy(active()),layers:copy(layers())});
  function communicate(message) {
    statusText = message || "";
    updateNotice();
  }
  function updateNotice() {
    const message = statusText || sourceMessages.get(selected)?.message || "";
    if ($("notice").textContent !== message) $("notice").textContent = message;
  }
  const renderer = window.BobLostSceneSources.createManager({onStatus(id, status){
    sourceMessages.set(id,status);
    if (id === selected) updateNotice();
  }});
  const sync = idOK ? window.BobLostSceneSync.create({room,onState(next) {
    if (gesture) { deferredState=next; return; }
    const old = state;
    state=next;
    if (!active()) {
      const requested=!old ? new URLSearchParams(location.search).get("scene") : null;
      sceneId=(requested&&next.scenes?.find(s=>String(s.id)===requested)?.id)||next.currentScene||next.scenes?.[0]?.id;
    }
    if (!selectionLayer()) selected=null;
    if (old && old.currentScene!==next.currentScene && active()) communicate("Você continua editando esta cena, sem trocar a cena ao vivo.");
    render(!editingControl());
  }, onStatus(status){
    const out=$("connection");
    if (out.textContent!==status.message) out.textContent=status.message;
    out.dataset.state=status.state;
    $("retry").hidden=!status.canRetry && status.state!=="conflict";
    $("discard").hidden=!["conflict","failed"].includes(status.state);
    $("save").disabled=!active();
    if (status.state==="failed" || status.state==="conflict") history.delete(status.sceneId || sceneId);
  }}) : null;

  function commit(next, record = true, options) {
    if (!active() || next.scene?.id !== sceneId || !sync) return false;
    if (next.layers.length + (state.layers.length - layers().length) > LIMIT) {
      communicate("Limite de 80 fontes no Studio. Remova uma fonte antes de adicionar outra.");
      return false;
    }
    const prev=basis();
    if (JSON.stringify(prev) === JSON.stringify(next)) return false;
    if (record) {
      const h=stack();
      h.past.push(prev);
      if (h.past.length>35) h.past.shift();
      h.future.length=0;
    }
    if (!sync.change(sceneId,next.scene,next.layers,options)) {
      if (record) stack().past.pop();
      communicate("Não foi possível alterar a cena agora. Confira a conexão.");
      return false;
    }
    return true;
  }
  function layerEdit(id, edit, allowLocked = false, options) {
    if (!active()) return;
    const s=basis(), i=s.layers.findIndex(l=>l.id===id);
    if (i<0 || (!allowLocked && s.layers[i].locked)) return;
    const replacement=edit(s.layers[i]);
    if (replacement) s.layers[i]=replacement;
    return commit(s,true,options);
  }
  function applyHistory(redo) {
    if (!active() || gesture) return;
    const h=stack(), from=redo?h.future:h.past, to=redo?h.past:h.future;
    if (!from.length) return;
    const current=basis(), previous=from.pop();
    if (commit(previous,false)) to.push(current);
    else from.push(previous);
    render();
  }
  function fit() {
    const frame=$("frame").getBoundingClientRect(), [w,h]=logical();
    const result=geom.fitViewport(frame.width-2,frame.height-2,w,h);
    stage.style.width=Math.max(1,result.width)+"px";
    stage.style.height=Math.max(1,result.height)+"px";
    stage.style.setProperty("--scene-logical-px",Math.max(.001,result.scale)+"px");
  }
  const observer=new ResizeObserver(() => fit());
  observer.observe($("frame"));
  function box(node,t) {
    Object.assign(node.style,{left:t.x+"%",top:t.y+"%",width:t.width*t.scaleX+"%",height:t.height*t.scaleY+"%"});
    node.style.setProperty("--rotation",t.rotation+"deg");
  }
  function cropCSS(t) {
    const {top,right,bottom,left}=t.crop;
    return "inset("+[top,right,bottom,left].map(x=>(x*100)+"%").join(" ")+")";
  }
  function renderCanvas(staged, guide) {
    const list=layers(), activeIds=new Set();
    const selectedLayer=selectionLayer();
    for (const [i,l] of list.entries()) {
      if (l.visible===false) continue;
      activeIds.add(l.id);
      let entry=parts.get(l.id);
      if (!entry) {
        const item=document.createElement("div"), host=document.createElement("div");
        item.className="part";item.dataset.layer=l.id;host.className="part-host";
        item.append(host);$("content").append(item);
        entry={item,host};parts.set(l.id,entry);
      }
      const t=l.id===selected && staged ? staged : geom.read(l);
      box(entry.item,t);
      entry.item.style.zIndex=String(i+1);
      entry.host.style.clipPath=cropCSS(t);
      entry.host.style.opacity=String(l.opacity??1);
      renderer.mount(l,entry.host,{portrait:logical()[0]===1080});
    }
    renderer.reconcile(activeIds);
    for (const [id,record] of parts) if (!activeIds.has(id)) {
      record.item.remove();parts.delete(id);sourceMessages.delete(id);
    }
    $("empty").hidden=activeIds.size>0;
    $("empty").textContent=state ? (active()?"Adicione uma fonte para começar.":"Nenhuma cena selecionada.") : "Carregando a cena…";
    stage.classList.toggle("preview",preview);
    const outline=$("selection");
    outline.hidden=preview||!selectedLayer||selectedLayer.visible===false;
    if (!outline.hidden) {
      const t=staged||geom.read(selectedLayer);
      box(outline,t);
      outline.classList.toggle("crop",mode==="crop");
      outline.classList.toggle("locked",!!selectedLayer.locked);
      outline.querySelector("span").textContent=types[selectedLayer.type]||"Fonte";
      for (const handle of outline.querySelectorAll("button")) handle.hidden=!!selectedLayer.locked;
    }
    setGuides(guide);
  }
  function setGuides(guide) {
    for (const axis of ["X","Y"]) {
      const el=$("guide"+axis), v=guide?.[axis.toLowerCase()];
      el.hidden=typeof v!=="number";
      if (!el.hidden) el.style[axis==="X"?"left":"top"]=v+"%";
    }
  }
  const badge=document.createElement("span");
  $("selection").append(badge);
  for (const [key,label] of Object.entries({nw:"Superior esquerdo",n:"Superior",ne:"Superior direito",e:"Direita",se:"Inferior direito",s:"Inferior",sw:"Inferior esquerdo",w:"Esquerda"})) {
    const b=document.createElement("button");b.className="h";b.dataset.edge=key;b.setAttribute("aria-label","Alça: "+label);b.tabIndex=-1;$("selection").append(b);
  }
  function render(drawer = true) {
    $("sceneName").textContent=active()?.name||"Editor de cenas";
    $("resolution").textContent=logical().join(" × ");
    $("preview").setAttribute("aria-pressed",String(preview));
    $("preview").textContent=preview?"Editar":"Prévia";
    if(selectionLayer()?.type==="screen"&&mode==="crop")mode="move";
    $("mode").dataset.kind=mode;
    $("mode").textContent=preview?"PRÉVIA LIMPA":mode==="crop"?"RECORTE":"MOVER / ESCALA";
    $("undo").disabled=!active()||!stack().past.length;
    $("redo").disabled=!active()||!stack().future.length;
    $("save").disabled=!active();
    const layer=selectionLayer();
    $("quick").hidden=!layer||preview;
    if(layer) {
      for(const el of $("quick").querySelectorAll("button")){
        const act=el.dataset.act;
        if(act==="visible")el.textContent=layer.visible===false?"Mostrar":"Ocultar";
        if(act==="lock")el.textContent=layer.locked?"Desbloquear":"Bloquear";
        if(["move","crop"].includes(act))el.setAttribute("aria-pressed",String(mode===act));
        el.disabled=(layer.locked&&!["lock","visible"].includes(act))||(layer.type==="screen"&&["visible","crop","forward","backward","duplicate"].includes(act));
      }
    }
    if (drawer) renderPanel();
    updateNotice();
    fit();
    renderCanvas();
  }
  function button(label,fn, options={}) {
    const b=document.createElement("button");b.textContent=label;b.disabled=!!options.disabled;
    if(options.className)b.className=options.className;
    if(options.aria)b.setAttribute("aria-label",options.aria);
    b.addEventListener("click",fn);
    return b;
  }
  function field(parent,label, value, update, options={}) {
    const l=document.createElement("label");l.className="field";
    const el=document.createElement(options.choices?"select":options.textarea?"textarea":"input");
    if (options.choices) for (const [k,v] of options.choices) {
      const opt=document.createElement("option");opt.value=k;opt.textContent=v;el.append(opt);
    } else if (!options.textarea) el.type=options.type||"text";
    el.disabled=!!options.disabled;
    if (options.maxLength) el.maxLength=options.maxLength;
    if(options.type==="checkbox"){ el.checked=!!value; l.append(el,document.createTextNode(label)); }
    else {
      if(options.numeric){el.type="text";el.inputMode="decimal";el.value=geom.format(value);}
      else el.value=value??"";
      l.append(document.createTextNode(label),el);
    }
    el.addEventListener("change",() => {
      if(options.numeric && (!el.value.trim() || !Number.isFinite(Number(el.value.replace(",","."))))){
        el.value=geom.format(value);return;
      }
      const v=options.type==="checkbox"?el.checked:options.numeric?geom.parse(el.value,value):el.value;
      const accepted=update(v);
      if(accepted===false)el.value=options.numeric?geom.format(value):String(value??"");
      if(options.numeric&&accepted!==false){
        const actual=options.read?.()??v;
        el.value=geom.format(actual);
      }
    });
    if(options.numeric)el.addEventListener("keydown", e=>{if(e.key==="Enter")el.blur();});
    parent.append(l);
    return el;
  }
  function paragraph(parent,text) {const p=document.createElement("p");p.textContent=text;parent.append(p);}
  function title(parent,text) {const h=document.createElement("h2");h.textContent=text;parent.append(h);}
  function editingControl(){return $("drawerBody").contains(document.activeElement)&&/^(INPUT|SELECT|TEXTAREA)$/.test(document.activeElement?.tagName);}
  function choosePanel(name){panel=name;statusText="";render();}
  function reorder(id,into,after=false) {
    const s=basis(), i=s.layers.findIndex(l=>l.id===id);
    if (i<0 || s.layers[i].locked || id===into || s.layers[i].type==="screen" || (s.layers.find(l=>l.id===into)?.type==="screen"&&!after)) return;
    const [layer]=s.layers.splice(i,1), t=s.layers.findIndex(l=>l.id===into);
    if(t<0)return;
    s.layers.splice(t+(after?1:0),0,layer);commit(s);
  }
  function order(id, step) {
    const list=layers(), i=list.findIndex(l=>l.id===id);
    if(i>=0 && list[i+step]) reorder(id,list[i+step].id,step>0);
  }
  let filterPreviewSource=null;
  function renderPanel() {
    if(filterPreviewSource){renderer.clearFilterPreview(filterPreviewSource);filterPreviewSource=null;}
    const body=$("drawerBody"), drawer=$("drawer");
    drawer.classList.toggle("open",!!panel);body.hidden=!panel;$("closeDrawer").hidden=!panel;
    for(const b of drawer.querySelectorAll("[data-panel]"))b.setAttribute("aria-pressed",String(b.dataset.panel===panel));
    body.replaceChildren();
    if (!panel) return;
    if (!active()){paragraph(body,"Aguardando uma cena…");return;}
    if (panel==="layers") return renderLayerList(body);
    if (panel==="add") return renderAdd(body);
    const l=selectionLayer();
    if (!l){paragraph(body,"Toque numa fonte no palco ou na lista de camadas.");return;}
    renderProperties(body,l);
  }
  function renderLayerList(body) {
    title(body,"Camadas");paragraph(body,"A primeira camada fica por cima. Arraste pelo puxador para reordenar.");
    const ul=document.createElement("ul");ul.className="list";
    for(const l of [...layers()].reverse()) {
      const li=document.createElement("li");li.className="row"+(selected===l.id?" current":"");li.dataset.row=l.id;
      const grip=document.createElement("span");grip.className="grip";grip.textContent=l.locked||l.type==="screen"?"·":"⠿";grip.setAttribute("aria-hidden","true");
      if(!l.locked&&l.type!=="screen")grip.addEventListener("pointerdown",e=>{orderDrag={id:l.id,pointer:e.pointerId};grip.setPointerCapture(e.pointerId);});
      li.append(grip,button(l.name+" · "+(types[l.type]||"Fonte"),()=>{selected=l.id;statusText="";render();},{className:"label"}),
        button("↑",()=>order(l.id,1),{aria:"Mover "+l.name+" para frente",disabled:l.locked||l.type==="screen"||l===layers().at(-1)}),
        button("↓",()=>order(l.id,-1),{aria:"Mover "+l.name+" para trás",disabled:l.locked||l.type==="screen"||l===layers()[0]||layers()[layers().indexOf(l)-1]?.type==="screen"}));
      ul.append(li);
    }
    if(!layers().length)paragraph(body,"A cena ainda não tem fontes.");
    body.append(ul);
    const bar=document.createElement("div");bar.className="actions";
    bar.append(button(logical()[0]===1080?"Usar cena horizontal":"Usar cena vertical",()=>{
      const next=basis();next.scene.orientation=next.scene.orientation==="portrait"?"landscape":"portrait";commit(next);
    }));
    body.append(bar);
  }
  document.addEventListener("pointermove",e=>{
    if(!orderDrag||orderDrag.pointer!==e.pointerId)return;
    const row=document.elementFromPoint(e.clientX,e.clientY)?.closest("[data-row]");
    for(const el of document.querySelectorAll(".row.over"))el.classList.remove("over");
    if(row&&row.dataset.row!==orderDrag.id)row.classList.add("over");
  });
  function finishOrder(e){
    if(!orderDrag||orderDrag.pointer!==e.pointerId)return;
    const id=orderDrag.id;orderDrag=null;
    const row=document.elementFromPoint(e.clientX,e.clientY)?.closest("[data-row]");
    for(const el of document.querySelectorAll(".row.over"))el.classList.remove("over");
    if(row&&e.type==="pointerup"){
      const b=row.getBoundingClientRect();
      reorder(id,row.dataset.row,e.clientY<b.top+b.height/2);
    }
  }
  document.addEventListener("pointerup",finishOrder);document.addEventListener("pointercancel",finishOrder);
  function renderProperties(host,l) {
    const t=geom.read(l), disabled=!!l.locked;
    const update=(key,value)=>layerEdit(l.id,d=>{d[key]=value;});
    const geometry=(key,value)=>layerEdit(l.id,d=>{
      const current=geom.read(d);
      if((key==="width"||key==="height")&&current.keepAspectRatio) {
        const other=key==="width"?"height":"width",max=key==="width"?100:200,otherMax=other==="width"?100:200;
        current[key]=Math.min(max,Math.max(1,Math.min(value,otherMax*current[key]/current[other])));
        current[other]=Math.max(1,Math.min(otherMax,current[other]*current[key]/t[key]));
      } else current[key]=value;
      return geom.write(d,current);
    });
    title(host,types[l.type]+" · "+l.name);
    field(host,"Nome",l.name,v=>{if(v.trim())update("name",v.trim());else return false;},{disabled,maxLength:100});
    const grid=document.createElement("div");grid.className="grid";host.append(grid);
    for(const [key,label] of [["x","Centro X (%)"],["y","Centro Y (%)"],["width","Largura (%)"],["height","Altura (%)"],["rotation","Rotação (°)"]].filter(([key])=>l.type!=="screen"||key!=="rotation")) {
      field(grid,label,t[key],v=>geometry(key,v),{numeric:true,disabled,read:()=>geom.read(selectionLayer()||l)[key]});
    }
    if(l.type!=="screen")field(grid,"Opacidade (%)",(l.opacity??1)*100,v=>update("opacity",Math.max(0,Math.min(1,v/100))),{numeric:true,disabled,read:()=>(selectionLayer()?.opacity??1)*100});
    field(host,"Manter proporção",t.keepAspectRatio,v=>geometry("keepAspectRatio",v),{type:"checkbox",disabled});
    if(l.type!=="screen")field(host,"Girar com dois dedos",allowRotate,v=>{allowRotate=v;},{type:"checkbox",disabled});
    const actions=document.createElement("div");actions.className="actions";host.append(actions);
    actions.append(button("Resetar transformação",()=>layerEdit(l.id,d=>geom.write(d,geom.reset(d))),{disabled}));
    if(l.type==="screen"){
      actions.append(button("Tela cheia",()=>layerEdit(l.id,d=>geom.write(d,{...geom.reset(d),width:100,height:100})),{disabled}));
      paragraph(host,"A captura já autorizada no Android usa esta posição e escala antes das overlays. Exige APK com composição de tela, modo Tela e overlays ligados. O retângulo no editor mostra somente a geometria; o vídeo real aparece no retorno do encoder. Sem iniciar captura aqui.");
    }
    if (l.type==="image") actions.append(
      button("Trocar imagem",()=>gallery(l.id),{disabled}),
      button("Preencher a cena",()=>layerEdit(l.id,d=>geom.write({...d,fit:"cover"},{...geom.reset(d),width:100,height:100})),{disabled})
    );
    if (["image","camera"].includes(l.type)) field(host,"Encaixe",l.fit||(l.type==="camera"?"cover":"contain"),v=>update("fit",v),{choices:[["contain","Ajustar inteiro"],["cover","Preencher"],["fill","Esticar"]],disabled});
    if(l.type==="camera"){
      field(host,"Câmera",l.cameraDeviceId?"device:"+l.cameraDeviceId:l.facingMode||"",v=>layerEdit(l.id,d=>{d.cameraDeviceId=v.startsWith("device:")?v.slice(7):"";d.facingMode=["user","environment"].includes(v)?v:undefined;}),{choices:[["","Padrão do aparelho"],["user","Frontal"],["environment","Traseira"],...(l.cameraDeviceId?[["device:"+l.cameraDeviceId,"Câmera já salva"]]:[])],disabled});
      field(host,"Espelhar câmera",l.mirror,v=>update("mirror",v),{type:"checkbox",disabled});
      actions.append(button("Abrir prévia da câmera",async()=>{communicate("");await renderer.startCamera(l.id);updateNotice();}),button("Fechar prévia",()=>renderer.stopCamera(l.id)));
      paragraph(host,"A prévia abre neste aparelho e não liga o microfone.");
    }
    if(l.type==="iframe"){
      field(host,"URL HTTPS",l.src,v=>{const url=webURL(v);if(!url){communicate("Use uma URL HTTPS válida. O endereço anterior foi mantido.");return false;}update("src",url);},{disabled,maxLength:4096});
      const size=document.createElement("div");size.className="grid";host.append(size);const [w,h]=logical();
      field(size,"Viewport largura (px)",l.viewportWidth??Math.round(w*t.width/100),v=>update("viewportWidth",Math.round(Math.max(64,Math.min(4096,v)))),{numeric:true,disabled,read:()=>selectionLayer()?.viewportWidth??l.viewportWidth});
      field(size,"Viewport altura (px)",l.viewportHeight??Math.round(h*t.height/100),v=>update("viewportHeight",Math.round(Math.max(64,Math.min(4096,v)))),{numeric:true,disabled,read:()=>selectionLayer()?.viewportHeight??l.viewportHeight});
      actions.append(button("Recarregar widget",()=>renderer.reload(l.id)));
      paragraph(host,"O Studio não adiciona fundo. Se a página externa pintar seu próprio fundo, use um endereço do provedor com transparência.");
    }
    if(l.type==="text"){
      field(host,"Texto",l.text,v=>{if(!v.trim())return false;update("text",v);},{textarea:true,disabled,maxLength:500});
      field(host,"Cor",l.color||"#ffffff",v=>update("color",v),{type:"color",disabled});
      field(host,"Tamanho (px)",l.fontSize||56,v=>update("fontSize",Math.max(8,Math.min(240,v))),{numeric:true,disabled,read:()=>selectionLayer()?.fontSize});
    }
    if(l.type==="countdown")paragraph(host,"A contagem salva permanece nesta cena. O temporizador é controlado no Studio.");
    if(["screen","camera"].includes(l.type)&&window.BobSourceVideoFilterControls){
      if(l.type==="camera"&&typeof state.settings?.globalCamera?.enabled==="boolean"){
        paragraph(host,"A câmera global tem filtros próprios no Início. Esta camada só é usada no modo de câmera por cena.");
      }
      window.BobSourceVideoFilterControls.mount(host,l.videoFilters,{
        title:"Filtros · "+types[l.type],disabled,
        onPreview:profile=>{if(l.type==="camera"){filterPreviewSource=l.id;renderer.previewFilters(l.id,profile);}},
        notice:l.type==="screen"?"Ajustes independentes da câmera. A imagem real aparece na prévia do encoder Android.":"Ajustes independentes da captura de tela.",
        onSave:filters=>{if(!active()||!selectionLayer()||selectionLayer().id!==l.id)return false;if(JSON.stringify(selectionLayer().videoFilters||[])===JSON.stringify(filters))return true;return layerEdit(l.id,d=>{d.videoFilters=filters;});}
      });
    }
  }
  function webURL(value) {
    try {const u=new URL(value.trim());return u.protocol==="https:"&&!u.username&&!u.password&&u.href.length<=4096?u.href:null;} catch {return null;}
  }
  function newLayer(type,label,properties={}) {
    return {id:crypto.randomUUID(),sceneId,type,name:label,x:50,y:50,width:35,height:30,visible:true,locked:false,...properties};
  }
  function addLayers(newLayers,expectedScene) {
    if (!active()||sceneId!==expectedScene){communicate("A cena mudou. Adicione a fonte novamente.");return;}
    const next=basis(), prev=selected;
    if(newLayers.some(l=>l.type==="screen")){if(next.layers.some(l=>l.type==="screen"))return;next.layers.unshift(...newLayers);}
    else next.layers.push(...newLayers);
    selected=newLayers.at(-1)?.id;panel="props";
    if(!commit(next)){selected=prev;render();return false;}
    return true;
  }
  function renderAdd(host) {
    const expected=sceneId;
    title(host,"Adicionar fonte");
    const bar=document.createElement("div");bar.className="actions";
    bar.append(button("Imagem da galeria",()=>gallery()),button("Câmera",()=>addLayers([newLayer("camera","Câmera",{keepAspectRatio:true})],expected)),button("Texto",()=>addLayers([newLayer("text","Texto",{text:"Seu texto",color:"#ffffff",fontSize:56})],expected)));
    bar.append(button("Captura de tela (Android)",()=>addLayers([newLayer("screen","Captura de tela",{width:100,height:100,keepAspectRatio:true})],expected),{disabled:layers().some(l=>l.type==="screen")}));
    host.append(bar);
    paragraph(host,window.BobStudioAssetUpload.RECOMMENDATION);
    const form=document.createElement("form");form.autocomplete="off";
    title(form,"Web Widget");
    const name=field(form,"Nome","Web Widget",()=>{},{maxLength:100});
    const input=field(form,"URL HTTPS","",()=>{},{type:"url",maxLength:4096});input.required=true;
    const submit=document.createElement("button");submit.className="primary";submit.textContent="Adicionar Web Widget";form.append(submit);
    form.addEventListener("submit",e=>{e.preventDefault();const url=webURL(input.value);if(!url){communicate("Informe um endereço HTTPS válido para o widget.");return;}addLayers([newLayer("iframe",name.value.trim()||"Web Widget",{src:url,keepAspectRatio:false})],expected);});
    host.append(form);
  }
  async function encodeImage(file) {
    if(!/^image\/(png|jpeg|webp|gif|heic|heif|avif)$/.test(file.type))throw Error("Escolha uma imagem PNG, JPG, WebP, GIF ou HEIF.");
    if(file.type==="image/gif")return window.BobStudioAssetUpload.upload(file,room,communicate);
    if(file.size>32*1024*1024)throw Error("A imagem é grande demais para importar neste aparelho.");
    const bitmap=await createImageBitmap(file), ratio=bitmap.width/bitmap.height;
    try{
      const canvas=document.createElement("canvas");const ctx=canvas.getContext("2d");
      const first=Math.min(1,1600/Math.max(bitmap.width,bitmap.height));
      let scale=first, data;
      while(scale>first*.21){
        canvas.width=Math.max(1,Math.round(bitmap.width*scale));canvas.height=Math.max(1,Math.round(bitmap.height*scale));
        ctx.drawImage(bitmap,0,0,canvas.width,canvas.height);data=canvas.toDataURL("image/webp",.81);
        if(data.length<=700000)return {src:data,ratio};
        scale*=.76;
      }
      throw Error("O arquivo não coube no limite da cena.");
    }finally{bitmap.close();}
  }
  function gallery(replaceId) {
    if(galleryPending){communicate("Aguarde o envio atual.");return;}
    const expected=sceneId, [w,h]=logical(), input=document.createElement("input");input.type="file";input.accept="image/*";input.multiple=!replaceId;input.hidden=true;
    document.body.append(input);
    input.addEventListener("cancel",()=>{galleryPending=false;input.remove();},{once:true});
    input.addEventListener("change",async()=>{
      if(galleryPending){input.remove();return;}
      galleryPending=true;
      try {
        const capacity=replaceId ? 1 : Math.min(8,LIMIT-(state?.layers.length||0));
        if(capacity<1){communicate("Limite de 80 fontes atingido.");return;}
        const files=Array.from(input.files||[]).slice(0,capacity), list=[];
        for(const file of files) if(file.type==="image/gif")await window.BobStudioAssetUpload.validate(file);
        for(const [i,file] of files.entries()){
          if(leaving||!active()||sceneId!==expected){communicate("A cena mudou. Selecione o arquivo novamente.");return;}
          const {src,ratio}=await encodeImage(file);
          if(leaving||!active()||sceneId!==expected){communicate("A cena mudou. Arquivos GIF enviados ficam disponíveis na biblioteca.");return;}
          if(replaceId){if(layerEdit(replaceId,d=>{d.src=src;}))communicate("Imagem atualizada.");return;}
          const height=Math.max(5,Math.min(55,35*w/(h*(ratio||w/h))));
          list.push(newLayer("image",file.name.replace(/\.[^.]+$/,"").slice(0,90)||"Imagem",{src,x:50+i,y:50+i,height,keepAspectRatio:true}));
        }
        if(list.length&&addLayers(list,expected)){if(files.some(file=>file.type==="image/gif"))communicate("GIF original enviado à biblioteca, sem redução de qualidade. Confira a prévia e salve a cena.");}
      }catch(e){communicate(e.message||"Não foi possível abrir a imagem.");}finally{galleryPending=false;input.remove();}
    },{once:true});
    input.click();
  }
  async function dialog(titleText,detail,action) {
    const d=$("confirmDialog");
    $("confirmTitle").textContent=titleText;$("confirmText").textContent=detail;$("confirmButton").textContent=action;
    if(d.open)return false;
    d.returnValue="";
    return new Promise(resolve=>{d.addEventListener("close",()=>resolve(d.returnValue==="accept"),{once:true});d.showModal();});
  }
  async function remove(id) {
    const expected=sceneId, l=layers().find(x=>x.id===id);
    if(!l||l.locked||!await dialog("Excluir fonte",l.type==="screen"?"Retirar esta geometria volta à captura em tela cheia no Android. Você pode desfazer.":"A fonte será removida desta cena. Você pode desfazer.","Excluir"))return;
    if(sceneId!==expected||!layers().some(x=>x.id===id&&!x.locked))return;
    const next=basis();next.layers=next.layers.filter(x=>x.id!==id);
    if(id===selected)selected=next.layers.at(-1)?.id||null;
    commit(next);
  }
  function action(act) {
    const l=selectionLayer();if(!l)return;
    if(l.type==="screen"&&["visible","crop","forward","backward","duplicate"].includes(act))return;
    statusText="";
    if(act==="move"||act==="crop"){mode=act;render();}
    if(act==="visible")layerEdit(l.id,d=>{d.visible=d.visible===false;},true);
    if(act==="lock")layerEdit(l.id,d=>{d.locked=!d.locked;},true);
    if(act==="delete")void remove(l.id);
    if(act==="forward"||act==="backward")order(l.id,act==="forward"?1:-1);
    if(act==="duplicate"&&!l.locked)addLayers([{...copy(l),id:crypto.randomUUID(),name:(l.name+" · cópia").slice(0,100),x:Math.min(100,(l.x??50)+3),y:Math.min(100,(l.y??50)+3)}],sceneId);
  }
  function point(e){return {x:e.clientX,y:e.clientY};}
  function toScene(p, rect){return {x:100*(p.x-rect.left)/rect.width,y:100*(p.y-rect.top)/rect.height};}
  function pair(p,q){return {x:(p.x+q.x)/2,y:(p.y+q.y)/2,dist:Math.hypot(q.x-p.x,q.y-p.y),angle:Math.atan2(q.y-p.y,q.x-p.x)};}
  function resetPinch(g) {
    const [a,b]=pointers.values();
    if(a&&b){g.pinch=pair(a,b);g.type="pinch";g.base=g.next||g.base;}
  }
  function options(g,rect){
    const [sceneWidth,sceneHeight]=logical();
    return {sceneWidth,sceneHeight,viewportWidth:rect.width,viewportHeight:rect.height,layers:layers(),excludeId:g.id,snap:!g.noSnap,lockAspectRatio:g.base.keepAspectRatio,allowRotate:allowRotate&&layers().find(l=>l.id===g.id)?.type!=="screen"};
  }
  let raf=0;
  function tick() {
    if(raf){cancelAnimationFrame(raf);raf=0;}
    const g=gesture;if(!g)return;
    const rect=stage.getBoundingClientRect(), a=pointers.get(g.primary);
    const opts=options(g,rect);
    let result;
    if(g.type==="pinch"&&pointers.size===2) {
      const [a,b]=pointers.values(), p=pair(a,b), origin=g.pinch;
      if(!origin||origin.dist<1)return;
      const pivot=toScene(origin,rect);
      result=geom.pinch(g.base,{scale:p.dist/origin.dist,rotation:(p.angle-origin.angle)*180/Math.PI,dx:100*(p.x-origin.x)/rect.width,dy:100*(p.y-origin.y)/rect.height,pivotX:pivot.x,pivotY:pivot.y},opts);
    } else if(a) {
      const dx=100*(a.x-g.start.x)/rect.width,dy=100*(a.y-g.start.y)/rect.height;
      if(!g.moved&&Math.hypot(a.x-g.start.x,a.y-g.start.y)<2)return;
      result=g.type==="crop"?geom.crop(g.base,g.edge,dx,dy,opts):g.edge?geom.resize(g.base,g.edge,dx,dy,opts):geom.move(g.base,dx,dy,opts);
    }
    if(result){g.moved=true;g.next=result.transform;renderCanvas(g.next,result.guides);}
  }
  stage.addEventListener("pointerdown",e=>{
    if(preview||e.button!==0||pointers.size>=2)return;
    if(gesture){
      if(gesture.type==="crop")return;
      pointers.set(e.pointerId,point(e));stage.setPointerCapture(e.pointerId);resetPinch(gesture);return;
    }
    const layerId=e.target.closest("[data-layer]")?.dataset.layer, edge=e.target.closest("[data-edge]")?.dataset.edge;
    const id=edge?selected:layerId;
    if(id!==selected){selected=id||null;statusText="";render();}
    const layer=selectionLayer();
    if(!layer||layer.locked||(mode==="crop"&&!edge))return;
    const from=point(e);
    pointers.set(e.pointerId,from);stage.setPointerCapture(e.pointerId);
    gesture={id:layer.id,scene:sceneId,revision:sync?.version?.(sceneId),base:geom.read(layer),start:from,primary:e.pointerId,edge,type:mode==="crop"?"crop":"move",noSnap:e.altKey};
    e.preventDefault();
  });
  stage.addEventListener("pointermove",e=>{
    if(!gesture||!pointers.has(e.pointerId))return;
    pointers.set(e.pointerId,point(e));
    if(!raf)raf=requestAnimationFrame(()=>{raf=0;tick();});
  });
  function endGesture(e) {
    if(!gesture||!pointers.has(e.pointerId))return;
    const g=gesture;
    if(e.type==="pointerup"){pointers.set(e.pointerId,point(e));tick();}
    pointers.delete(e.pointerId);
    if(pointers.size&&e.type==="pointerup"){
      const [key,p]=pointers.entries().next().value;
      g.primary=key;g.start=p;g.base=g.next||g.base;g.type="move";g.edge=null;return;
    }
    gesture=null;pointers.clear();
    if(raf){cancelAnimationFrame(raf);raf=0;}
    if(deferredState){state=deferredState;deferredState=null;}
    if(e.type==="pointerup"&&g.next&&sceneId===g.scene)layerEdit(g.id,d=>geom.write(d,g.next),false,{expectedVersion:g.revision});
    render();
  }
  stage.addEventListener("pointerup",endGesture);stage.addEventListener("pointercancel",endGesture);stage.addEventListener("lostpointercapture",endGesture);
  document.querySelectorAll("[data-panel]").forEach(b=>b.onclick=()=>choosePanel(panel===b.dataset.panel?null:b.dataset.panel));
  document.querySelectorAll("[data-act]").forEach(b=>b.onclick=()=>action(b.dataset.act));
  $("closeDrawer").onclick=()=>choosePanel(null);
  $("undo").onclick=()=>applyHistory(false);$("redo").onclick=()=>applyHistory(true);
  $("save").onclick=()=>sync?.flush();$("retry").onclick=async()=>{
    const conflict=$("connection").dataset.state==="conflict";
    if(conflict&&!await dialog("Reaplicar rascunho?","A cena recebeu uma mudança em outro aparelho. Reaplicar usa as suas camadas no lugar da versão mais recente.","Reaplicar"))return;
    sync?.retry(sceneId,{acceptConflict:conflict});
  };$("discard").onclick=()=>sync?.discard(sceneId);
  $("preview").onclick=()=>{preview=!preview;if(preview)panel=null;render();};
  async function leaveForStudio(area){
    if(galleryPending){communicate("Aguarde o envio ou feche a seleção de arquivos antes de sair.");return;}
    if(sync?.hasPending()&&!await dialog("Sair do editor?","Existem alterações ainda não confirmadas na nuvem.","Sair"))return;
    leaving=true;
    const destination=new URL("/studio/"+encodeURIComponent(room),location.origin);
    destination.searchParams.set("area",area);
    if(area==="transitions"&&sceneId)destination.searchParams.set("scene",sceneId);
    location.assign(destination.href);
  }
  $("back").onclick=()=>leaveForStudio("scenes");
  $("editorTransitions").onclick=()=>leaveForStudio("transitions");
  document.addEventListener("keydown",e=>{
    if(e.key==="Escape"&&!$("confirmDialog").open){choosePanel(null);return;}
    if(/INPUT|TEXTAREA|SELECT/.test(document.activeElement?.tagName)||$("confirmDialog").open||preview)return;
    if((e.ctrlKey||e.metaKey)&&e.key.toLowerCase()==="z"){e.preventDefault();applyHistory(e.shiftKey);return;}
    if(e.key==="Delete"){e.preventDefault();action("delete");return;}
    const deltas={ArrowUp:[0,-.5],ArrowDown:[0,.5],ArrowLeft:[-.5,0],ArrowRight:[.5,0]}, vector=deltas[e.key];
    if(vector&&document.activeElement===stage&&selectionLayer()&&!selectionLayer().locked){
      e.preventDefault();const [sceneWidth,sceneHeight]=logical();
      layerEdit(selected,d=>geom.write(d,geom.move(geom.read(d),...vector,{sceneWidth,sceneHeight,snap:false}).transform));
    }
  });
  addEventListener("beforeunload",e=>{if(!leaving&&sync?.hasPending()){e.preventDefault();e.returnValue="";}});
  addEventListener("pagehide",e=>{if(!e.persisted){renderer.destroy();sync?.destroy();}});
  if(sync)sync.start();
  else{$("connection").textContent="Identificador de sala inválido.";communicate("Volte ao Studio e abra o editor pela cena.");}
  render();
})();
