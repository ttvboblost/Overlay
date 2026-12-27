/* Standalone pages share the existing appearance preference. No account,
   session, room, media or backend state is modified. */
(() => {
  const root=document.documentElement;
  if(!root.hasAttribute("data-bl-visual")||root.classList.contains("output-mode"))return;
  let theme="dark";
  try{if(localStorage.getItem("bobLostStudioTheme")==="light")theme="light";}catch{}
  const paint=()=>{
    root.dataset.studioTheme=theme;
    document.querySelector('meta[name="theme-color"]')?.setAttribute("content",theme==="light"?"#f4f6f7":"#121415");
  };
  paint();
  const setup=()=>{
    if(!["auth","privacy"].includes(root.dataset.blVisual))return;
    const host=document.querySelector("main");
    if(!host)return;
    const button=document.createElement("button");button.type="button";button.className="bl-standalone-theme";
    const label=()=>{button.textContent=theme==="light"?"☾ Tema escuro":"☼ Tema claro";};
    button.onclick=()=>{
      theme=theme==="light"?"dark":"light";try{localStorage.setItem("bobLostStudioTheme",theme);}catch{}
      paint();label();
    };
    label();host.prepend(button);
    // One real support service, two views. Existing API, upload, submission
    // feedback and ticket list keep their original elements and listeners.
    const form=document.getElementById("submit")?.closest(".panel");
    const tickets=document.getElementById("tickets")?.closest(".panel");
    if(!form||!tickets||form===tickets)return;
    const bar=document.createElement("nav");bar.className="bl-support-tabs";bar.setAttribute("aria-label","Central de suporte");
    const report=document.createElement("button"),history=document.createElement("button");
    report.type=history.type="button";report.textContent="Reportar bug";history.textContent="Meus chamados";
    const show=reporting=>{
      form.hidden=!reporting;tickets.hidden=reporting;
      report.setAttribute("aria-pressed",String(reporting));history.setAttribute("aria-pressed",String(!reporting));
      const heading=host.querySelector("h1");if(heading)heading.textContent=reporting?"Reportar problema":"Central de suporte";
    };
    report.onclick=()=>show(true);history.onclick=()=>show(false);bar.append(report,history);form.before(bar);show(location.hash==="#report");
  };
  if(document.readyState==="loading")document.addEventListener("DOMContentLoaded",setup,{once:true});else setup();
})();
