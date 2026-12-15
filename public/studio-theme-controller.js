/* Theme preference controller — presentation only; no application state is touched. */
(()=>{
 const KEY="bobLostStudioTheme";
 const root=document.documentElement;
 const read=()=>{try{return localStorage.getItem(KEY)==="light"?"light":"dark"}catch{return "dark"}};
 const apply=theme=>{
  const value=theme==="light"?"light":"dark";
  root.dataset.studioTheme=value;
  const button=document.getElementById("studioThemeToggle");
  if(button){button.setAttribute("aria-label",value==="dark"?"Ativar tema claro":"Ativar tema escuro");button.title=value==="dark"?"Mudar para tema claro":"Mudar para tema escuro";button.innerHTML='<span class="theme-glyph" aria-hidden="true">'+(value==="dark"?"☼":"☾")+'</span><span>'+(value==="dark"?"Tema claro":"Tema escuro")+'</span>';}
  try{localStorage.setItem(KEY,value)}catch{}
 };
 apply(read());
 const install=()=>{
  const actions=document.querySelector(".top-actions");
  if(!actions||document.getElementById("studioThemeToggle"))return;
  const button=document.createElement("button");
  button.type="button";button.id="studioThemeToggle";button.className="secondary";
  button.addEventListener("click",()=>apply(root.dataset.studioTheme==="dark"?"light":"dark"));
  const chat=document.getElementById("openChatDeck");
  actions.insertBefore(button,chat||actions.firstChild);
  apply(root.dataset.studioTheme);
 };
 if(document.readyState==="loading")document.addEventListener("DOMContentLoaded",install,{once:true});else install();
 const observer=new MutationObserver(install);
 observer.observe(document.documentElement,{childList:true,subtree:true});
 setTimeout(()=>observer.disconnect(),12000);
})();