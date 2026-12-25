(() => {
  "use strict";
  // Only injected into the authenticated Studio document on staging.
  if ((location.pathname!=="/test-premium" && !location.pathname.startsWith("/studio/")) || window.self!==window.top) return;
  const native = Boolean(window.Capacitor?.isNativePlatform?.() ||
    window.Capacitor?.getPlatform?.()==="android" || /; wv\)/.test(navigator.userAgent));
  function attach(page){
    const panel=document.createElement("section");
    panel.className="panel";
    panel.id="studioBillingTest";
    panel.innerHTML='<h2>Bob Lost Premium</h2><p class="small">Ambiente de teste. Nenhuma cobrança real.</p>'+
      '<p role="status" aria-live="polite"></p><div class="row" style="gap:8px;flex-wrap:wrap">'+
      '<button type="button" data-pay hidden></button><button type="button" data-portal hidden>Gerenciar assinatura</button>'+
      '<button type="button" data-refresh class="secondary">Atualizar</button></div>';
    page.prepend(panel);
    const status=panel.querySelector('[role="status"]');
    const pay=panel.querySelector("[data-pay]"),manage=panel.querySelector("[data-portal]");
    const refresh=panel.querySelector("[data-refresh]");
    let csrf="",busy=false;
    async function request(action){
      if(busy)return;
      busy=true;
      for(const b of panel.querySelectorAll("button"))b.disabled=true;
      pay.hidden=manage.hidden=true;
      status.textContent=action==="status"?"Consultando o plano…":"Abrindo a Stripe…";
      try{
        const response=await fetch("/api/billing/"+action,{credentials:"same-origin",cache:"no-store",
          signal:AbortSignal.timeout(25000),redirect:"error",...(action==="status"?{}:{
            method:"POST",headers:{"Content-Type":"application/json","X-Studio-CSRF":csrf},body:"{}"})});
        if(!response.ok)throw Error();
        const data=await response.json();
        if(action!=="status"){
          const target=new URL(data.url);
          if(native || target.origin!==(action==="portal"?"https://billing.stripe.com":"https://checkout.stripe.com"))throw Error();
          location.assign(target.href);return;
        }
        if(!data.sandbox || !data.csrf)throw Error();
        csrf=data.csrf;
        const until=data.until?new Date(data.until*1000).toLocaleDateString("pt-BR"):"";
        status.textContent=({active:"Premium de teste ativo até "+until+".",ending:"Renovação cancelada. Acesso até "+until+".",
          pending:"Aguardando confirmação do pagamento.",review:"Pagamento em análise. Evite pagar novamente.",
          free:"Plano gratuito."})[data.state]||"Plano não confirmado.";
        if(!native){
          pay.textContent="Testar por "+(data.amount/100).toLocaleString("pt-BR",{style:"currency",currency:"BRL"})+" por mês";
          pay.hidden=data.state!=="free";manage.hidden=!data.customer;
        }
      }catch{
        status.textContent="Não foi possível confirmar o plano. Atualize antes de tentar de novo.";
      }finally{
        busy=false;for(const b of panel.querySelectorAll("button"))b.disabled=false;
      }
    }
    pay.onclick=()=>request("checkout");manage.onclick=()=>request("portal");refresh.onclick=()=>request("status");
    const sync=()=>{if(!page.classList.contains("hidden"))void request("status");};
    new MutationObserver(sync).observe(page,{attributes:true,attributeFilter:["class"]});
    window.addEventListener("pageshow",sync);
    sync();
  }
  const observer=new MutationObserver(find);
  function find(){
    const page=document.getElementById("page-settings");
    if(page){observer.disconnect();attach(page);}
  }
  observer.observe(document.body,{childList:true,subtree:true});find();
})();
