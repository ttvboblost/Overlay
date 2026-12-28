(function(global){
  "use strict";
  const names={natural:"Natural",vibrante:"Vibrante",cinematico:"Cinemático",gaming:"Gaming",youcut:"YouCut +30 (referência)"};
  const labels={hue:"Matiz",saturation:"Saturação",contrast:"Contraste",brightness:"Brilho",gamma:"Gama",temperature:"Temperatura",
    amount:"Intensidade",red:"Vermelho",green:"Verde",blue:"Azul",similarity:"Similaridade",smoothness:"Suavidade",
    left:"Esquerda",right:"Direita",top:"Superior",bottom:"Inferior",radius:"Arredondamento",feather:"Suavização",strength:"Intensidade"};
  const model=global.BobSourceVideoFilters;
  const presetFor=stack=>{
    const normalized=model.normalize(stack);
    if(!normalized.length)return "natural";
    const key=JSON.stringify(normalized);
    return Object.keys(names).find(name=>JSON.stringify(model.preset(name))===key)||"custom";
  };
  function mount(host,initial,{onSave,onPreview=()=>{},disabled=false,title="Filtros de vídeo",notice=""}={}){
    let stack=model.normalize(initial),saving=false;
    const doc=host.ownerDocument;
    const el=(tag,text)=>{const x=doc.createElement(tag);if(text!==undefined)x.textContent=text;return x;};
    const button=(label,action,off=false)=>{const b=el("button",label);b.type="button";b.disabled=disabled||saving||off;b.addEventListener("click",action);return b;};
    const select=(entries,label)=>{const s=el("select");s.setAttribute("aria-label",label);for(const [k,v] of entries){const o=el("option",v);o.value=k;s.append(o);}s.disabled=disabled||saving;return s;};
    const section=el("section");section.className="source-filter-controls";
    const feedback=el("p",notice);feedback.setAttribute("role","status");
    const preview=()=>{if(!disabled)onPreview(model.normalize(stack));};
    const saveStack=async()=>{
      if(disabled||saving)return;
      const packed=model.packStack(stack);saving=true;redraw();
      try{const ok=await onSave(packed);if(ok===false)throw Error("Não foi possível confirmar. Tente novamente.");feedback.textContent="Filtros salvos nesta fonte.";}
      catch(e){feedback.textContent=e.message||"Não foi possível salvar.";}
      finally{saving=false;redraw();}
    };
    const redraw=()=>{
      preview();
      section.replaceChildren(el("h2",title),feedback);
      const presets=select([...Object.entries(names),["custom","Personalizado"]],"Presets de cor");
      presets.querySelector('option[value="custom"]').disabled=true;
      const apply=button("Aplicar preset",async()=>{
        if(!Object.hasOwn(names,presets.value))return;
        stack=model.preset(presets.value);
        await saveStack();
      },presetFor(stack)==="custom");
      const syncPreset=()=>{presets.value=presetFor(stack);apply.disabled=disabled||saving||presets.value==="custom";};
      presets.addEventListener("change",()=>{apply.disabled=disabled||saving||presets.value==="custom";});
      syncPreset();
      section.append(presets,apply);
      const catalog=select(Object.entries(model.catalog),"Adicionar filtro");
      const file=el("input");file.type="file";file.accept=".cube";file.hidden=true;
      file.addEventListener("change",async()=>{
        try{
          if(!file.files?.[0])return;
          const lut=model.parseCube(await file.files[0].text());
          stack=model.normalize([...stack,{type:"lut",lut}]);feedback.textContent="LUT importada. O Studio usa uma versão compacta para preservar desempenho.";
          redraw();
        }catch(error){feedback.textContent=error.message||"LUT inválida.";}
      });
      section.append(catalog,button("＋ Adicionar",()=>{
        if(catalog.value==="lut"){
          if(stack.some(f=>f.type==="lut")){feedback.textContent="Remova a LUT anterior para adicionar outra.";return;}
          file.click();return;
        }
        stack=model.normalize([...stack,{type:catalog.value}]);redraw();
      },stack.length>=model.MAX_FILTERS),file);
      if(!stack.length)section.append(el("p","Sem filtros nesta fonte. Adicione um da lista."));
      stack.forEach((f,i)=>{
        const card=el("fieldset");card.className="source-filter-card";
        const legend=el("legend",model.catalog[f.type]);card.append(legend);
        const enable=el("input");enable.type="checkbox";enable.checked=f.enabled;enable.disabled=disabled||saving;
        enable.addEventListener("change",()=>{f.enabled=enable.checked;syncPreset();preview();});
        const toggle=el("label"," Ativo");toggle.prepend(enable);card.append(toggle);
        const reorder=(dir)=>{const j=i+dir;[stack[i],stack[j]]=[stack[j],stack[i]];redraw();};
        const actions=el("div");actions.className="source-filter-actions";
        actions.append(button("↑",()=>reorder(-1),i===0),button("↓",()=>reorder(1),i===stack.length-1),button("Remover",()=>{stack.splice(i,1);redraw();}));card.append(actions);
        for(const [k,[min,max]] of Object.entries(model.rules[f.type])){
          const label=el("label",labels[k]||k);const range=el("input");range.type="range";range.min=min;range.max=max;range.step=1;range.value=f.params[k];range.disabled=disabled||saving;
          const value=el("output",String(f.params[k]));range.setAttribute("aria-label",labels[k]||k);
          range.addEventListener("input",()=>{f.params[k]=Number(range.value);value.textContent=range.value;syncPreset();preview();});
          label.append(range,value);card.append(label);
        }
        section.append(card);
      });
      const actions=el("div");actions.className="source-filter-actions";
      actions.append(button("Redefinir filtros",()=>{stack=[];redraw();}),button("Salvar filtros",saveStack));
      section.append(actions);
    };
    redraw();host.append(section);
    return section;
  }
  global.BobSourceVideoFilterControls=Object.freeze({mount});
})(globalThis);
