(() => {
  "use strict";
  let current;
  const controlFor = target => {
    if (!(target instanceof HTMLSelectElement) || target.multiple || target.size > 1 ||
        target.matches(":disabled,[data-native-picker]") ||
        document.documentElement.classList.contains("output-mode")) return null;
    return target.closest("#studio,#blsLive,#micSettings,.app") ? target : null;
  };
  const visibleOptions = select => Array.from(select.options).filter(option =>
    !option.hidden && !option.closest("optgroup[hidden]"));
  function close(restore = false) {
    if (!current) return;
    const {select,menu} = current;
    current = null;
    menu.remove();
    select.removeAttribute("aria-controls");
    select.removeAttribute("aria-expanded");
    if (restore && select.isConnected && !select.disabled) select.focus({preventScroll:true});
  }
  function nameFor(select) {
    if (select.getAttribute("aria-label")) return select.getAttribute("aria-label");
    const label = select.labels?.[0]?.cloneNode(true);
    label?.querySelectorAll("select,input,button").forEach(el => el.remove());
    return label?.textContent.trim() || "Escolher opção";
  }
  function open(select, fromEnd = false) {
    if (current?.select === select) return close(true);
    close();
    const options = visibleOptions(select);
    if (!options.length) return;
    const selectable = options.filter(option => !option.disabled && !option.closest("optgroup[disabled]"));
    if (!selectable.length) return;
    const menu = document.createElement("div");
    menu.id = "studioSelectPopup";
    menu.className = "studio-select-popup";
    menu.setAttribute("role","listbox");
    menu.setAttribute("aria-label",nameFor(select));
    const rows = [];
    function choose(option) {
      const valid = select.isConnected && controlFor(select) && option.closest("select") === select &&
        !option.disabled && !option.closest("optgroup[disabled],[hidden]");
      const changed = valid && select.selectedIndex !== option.index;
      close(true);
      if (!changed) return;
      select.selectedIndex = option.index;
      select.dispatchEvent(new Event("input",{bubbles:true}));
      select.dispatchEvent(new Event("change",{bubbles:true}));
    }
    for (const option of options) {
      const row = document.createElement("div");
      const enabled = selectable.includes(option);
      row.className = "studio-select-option";
      row.setAttribute("role","option");
      row.setAttribute("aria-selected",String(option.index === select.selectedIndex));
      row.textContent = option.label;
      if (!enabled) row.setAttribute("aria-disabled","true");
      else {
        row.tabIndex = -1;
        row.addEventListener("click",() => choose(option));
        rows.push({row,option});
      }
      menu.append(row);
    }
    const rect = select.getBoundingClientRect();
    const vh = document.documentElement.clientHeight, vw = document.documentElement.clientWidth;
    const width = Math.min(vw - 16, 360, Math.max(170,rect.width));
    const below = vh - rect.bottom - 12, above = rect.top - 12;
    const up = below < Math.min(230,options.length * 44) && above > below;
    const room = Math.max(48,up ? above : below);
    menu.style.width = width + "px";
    menu.style.left = Math.max(8,Math.min(vw - width - 8,rect.left)) + "px";
    menu.style.maxHeight = Math.min(268,room) + "px";
    if (up) menu.style.bottom = (vh - rect.top + 4) + "px";
    else menu.style.top = (rect.bottom + 4) + "px";
    // A native HTML dialog lives above the page; keep its list in the same layer.
    (select.closest("dialog[open]") || document.body).append(menu);
    current = {select,menu};
    select.setAttribute("aria-controls",menu.id);
    select.setAttribute("aria-expanded","true");
    let index = rows.findIndex(({option}) => option.index === select.selectedIndex);
    if (index < 0) index = fromEnd ? rows.length - 1 : 0;
    function focusRow() {
      const row=rows[index].row;
      row.focus({preventScroll:true});
      if (row.offsetTop < menu.scrollTop) menu.scrollTop=row.offsetTop;
      else if (row.offsetTop+row.offsetHeight > menu.scrollTop+menu.clientHeight)
        menu.scrollTop=row.offsetTop+row.offsetHeight-menu.clientHeight;
    }
    focusRow();
    let typed = "", lastTyped = 0;
    menu.addEventListener("keydown",event=>{
      switch(event.key){
        case "Escape":
          event.preventDefault(); event.stopImmediatePropagation(); close(true); return;
        case "Tab":
          close(true); return;
        case "ArrowDown": index=(index+1)%rows.length; break;
        case "ArrowUp": index=(index+rows.length-1)%rows.length; break;
        case "Home": index=0; break;
        case "End": index=rows.length-1; break;
        case "Enter":
        case " ":
          event.preventDefault(); choose(rows[index].option); return;
        default: {
          if (event.key.length !== 1 || event.ctrlKey || event.altKey || event.metaKey) return;
          const time=Date.now();
          typed = (time-lastTyped<600 ? typed : "") + event.key.toLocaleLowerCase();
          lastTyped=time;
          const match=rows.findIndex(({option})=>option.label.trim().toLocaleLowerCase().startsWith(typed));
          if (match < 0) return;
          index=match;
        }
      }
      event.preventDefault();
      focusRow();
    });
  }

  // Suppress the system popup only when the app can supply an equivalent single-select.
  document.addEventListener("mousedown",event=>{
    if (event.button===0 && controlFor(event.target)) event.preventDefault();
  },true);
  document.addEventListener("pointerdown",event=>{
    if (current && !current.menu.contains(event.target) && event.target !== current.select) close();
  },true);
  document.addEventListener("click",event=>{
    const select = controlFor(event.target);
    if (!select) return;
    event.preventDefault();
    open(select);
  },true);
  document.addEventListener("keydown",event=>{
    const select = controlFor(event.target);
    if (!select || ![" ","Enter","ArrowDown","ArrowUp","F4"].includes(event.key)) return;
    event.preventDefault();
    open(select,event.key === "ArrowUp");
  },true);
  document.addEventListener("scroll",event=>{
    if (current && !current.menu.contains(event.target)) close(true);
  },true);
  window.addEventListener("resize",()=>close(true));
  window.visualViewport?.addEventListener("resize",()=>close(true));
  document.addEventListener("close",event=>{
    if (current && event.target.contains(current.menu)) close();
  },true);
})();
