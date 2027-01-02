/* Personal profile: read-only verified account identity in the authenticated Studio shell.
 * No identity values in storage, URL parameters, analytics, or a public page.
 */
(() => {
  "use strict";
  const platforms={twitch:"Twitch",youtube:"YouTube",kick:"Kick"};
  const states=new Set(["conectado","não conectado","não configurado","indisponível","verificando"]);
  const make=(tag,cls="",text="")=>{const node=document.createElement(tag);node.className=cls;node.textContent=text;return node;};
  const clean=(value,max)=>typeof value==="string"?value.trim().slice(0,max):"";
  const photoUrl=value=>{
    try{
      const url=new URL(value);
      if(url.protocol!=="https:"||url.username||url.password||url.port||
        !(url.hostname==="googleusercontent.com"||url.hostname.endsWith(".googleusercontent.com")))return "";
      // A provider avatar never needs credentials or account data in a referrer.
      url.search="";url.hash="";return url.href;
    }catch{return "";}
  };
  const initials=name=>(clean(name,100).split(/\s+/).filter(Boolean).slice(0,2).map(part=>[...part][0]).join("").toUpperCase()||"?");
  function button(text,click){
    const b=make("button","secondary bl-profile-button",text);b.type="button";b.addEventListener("click",click);return b;
  }
  function link(text,href){const a=make("a","bl-profile-link",text);a.href=href;return a;}
  function mount(page,go,getConnections,openModName){
    if(!page)return null;
    let opened=false,verified=false,revision=0,request=null;
    const shell=make("div","bl-profile"),status=make("p","bl-profile-status","Abra seu perfil para consultar a conta.");
    status.setAttribute("role","status");status.setAttribute("aria-live","polite");
    const retry=button("Atualizar perfil",()=>void load()),back=button("Voltar ao Início",()=>go("overview"));
    const intro=make("div","bl-profile-intro");intro.append(make("h2","","Meu perfil"),make("p","bl-profile-note","Informações da sua conta e direitos de privacidade."));
    const retryBar=make("div","bl-profile-actions");retryBar.append(back,retry);
    const identity=make("section","bl-profile-card");
    const identityHeading=make("h3","","Conta do Studio");identity.append(identityHeading);
    const hero=make("div","bl-profile-hero"),avatar=make("span","bl-profile-avatar","?");avatar.setAttribute("aria-hidden","true");
    const hello=make("div"),title=make("strong","","Nome não informado"),subtitle=make("small","","Conta Google");
    hello.append(title,subtitle);hero.append(avatar,hello);identity.append(hero);
    const data=make("dl","bl-profile-fields"),fields={};
    for(const [key,label] of [["name","Nome da conta"],["email","E-mail da conta"],["provider","Método de login"],["role","Tipo de conta"]]){
      const row=make("div");const term=make("dt","",label),value=make("dd","","—");value.id="profile-"+key;fields[key]=value;row.append(term,value);data.append(row);
    }
    identity.append(data,make("p","bl-profile-note","Nome, e-mail e foto vêm da conta Google usada no login. Altere-os no Google ou solicite correção ao Studio; os campos acima não são editáveis aqui."));
    if(typeof openModName==="function"){
      const preference=make("div","bl-profile-preference");
      preference.append(make("p","bl-profile-note","O nome de exibição do MOD Center é uma preferência do aplicativo, separada do nome da conta Google."),button("Editar nome de exibição do MOD Center",openModName));
      identity.append(preference);
    }
    const connections=make("section","bl-profile-card");
    connections.append(make("h3","","Plataformas conectadas"),make("p","bl-profile-note","Autorizações da sua conta. Não indicam que você está ao vivo."));
    const grid=make("div","bl-profile-platforms"),platformNodes={};
    for(const [platform,name] of Object.entries(platforms)){
      const row=make("div","bl-profile-platform");
      const key=make("span","bl-profile-platform-mark",name[0]);key.dataset.platform=platform;key.setAttribute("aria-hidden","true");
      const copy=make("div");copy.append(make("strong","",name));const value=make("span","bl-profile-platform-state","Não consultado");value.id="profile-connection-"+platform;platformNodes[platform]=value;copy.append(value);row.append(key,copy);grid.append(row);
    }
    connections.append(grid,button("Gerenciar conexões",()=>go("links")));
    const privacy=make("section","bl-profile-card bl-profile-rights");
    privacy.append(make("h3","","Privacidade e seus dados"),make("p","bl-profile-note","Exerça seus direitos gratuitamente. O envio de um pedido não altera ou exclui dados automaticamente."));
    const actions=make("div","bl-profile-rights-actions");
    for(const [name,href] of [["Central de Privacidade","/privacy-center"],["Solicitar acesso ou cópia dos dados","/privacy-center"],["Solicitar correção ou exclusão","/privacy-center"],["Suporte autenticado • login e conta","/support#report"]])actions.append(link(name,href));
    privacy.append(actions,make("p","bl-profile-note","Use a Central de Privacidade para encontrar o canal oficial de solicitações de dados. Nunca envie senhas, tokens ou chaves de transmissão. A identidade e o escopo do pedido serão verificados antes de qualquer entrega ou eliminação."));
    const columns=make("div","bl-profile-columns");columns.append(identity,connections,privacy);
    const renew=link("Entrar novamente","/login?next="+encodeURIComponent(location.pathname));renew.hidden=true;
    shell.append(intro,retryBar,status,renew,columns);page.append(shell);
    function clear(){
      verified=false;
      avatar.replaceChildren(document.createTextNode("?"));title.textContent="Nome não informado";
      for(const value of Object.values(fields))value.textContent="—";
      for(const value of Object.values(platformNodes)){value.textContent="Não consultado";delete value.dataset.status;}
      columns.hidden=true;
    }
    function updateConnections(){
      if(!verified||!opened)return;
      const snapshot=getConnections()||{};
      for(const [key,node] of Object.entries(platformNodes)){
        const value=states.has(snapshot[key])?snapshot[key]:"indisponível";
        node.dataset.status=value;node.textContent=value[0].toUpperCase()+value.slice(1);
      }
    }
    function paint(user){
      const name=clean(user.name,120),email=clean(user.email,254),role=user.role;
      avatar.replaceChildren(document.createTextNode(initials(name||email)));
      const url=photoUrl(user.picture);
      if(url){
        const image=make("img");image.alt="";image.referrerPolicy="no-referrer";image.decoding="async";
        image.addEventListener("error",()=>{if(image.parentNode===avatar)image.remove();});
        avatar.append(image);image.src=url;
      }
      title.textContent=name||"Nome não informado";fields.name.textContent=name||"Não informado";
      fields.email.textContent=email||"Não informado";fields.provider.textContent="Google";
      fields.role.textContent=role==="owner"?"Administrador do Studio":role==="user"?"Usuário do Studio":"Não informado";
      verified=true;columns.hidden=false;updateConnections();
    }
    function stop(){
      revision++;request?.abort();request=null;retry.disabled=false;clear();
    }
    async function load(){
      stop();if(!opened||document.hidden)return;
      const version=revision;const control=new AbortController();request=control;
      retry.disabled=true;renew.hidden=true;status.textContent="Confirmando a sua sessão…";
      const timeout=setTimeout(()=>control.abort(),12000);
      try{
        const response=await fetch("/api/auth/me",{credentials:"same-origin",cache:"no-store",signal:control.signal});
        if(version!==revision||!opened||document.hidden)return;
        if(response.status===401){renew.hidden=false;status.textContent="Sua sessão terminou. Entre novamente para acessar o perfil.";return;}
        if(!response.ok)throw Error("session_unavailable");
        const result=await response.json();
        if(version!==revision||!opened||document.hidden)return;
        if(result.authenticated!==true||!result.user||typeof result.user!=="object"){
          renew.hidden=false;status.textContent="Não foi possível confirmar a sua sessão. Entre novamente.";return;
        }
        paint(result.user);status.textContent="Sessão confirmada. Seus dados são exibidos apenas nesta conta.";
      }catch{
        if(version===revision&&opened&&!document.hidden)status.textContent="Não foi possível confirmar a sessão. Confira sua conexão e tente novamente.";
      }finally{
        clearTimeout(timeout);if(version===revision){retry.disabled=false;request=null;}
      }
    }
    clear();
    const enter=()=>{opened=true;void load();};
    const leave=()=>{opened=false;stop();renew.hidden=true;status.textContent="Abra seu perfil para consultar a conta.";};
    window.addEventListener("pagehide",()=>stop());
    window.addEventListener("pageshow",()=>{if(opened)void load();});
    document.addEventListener("visibilitychange",()=>{if(document.hidden){stop();status.textContent="Sessão a confirmar.";}else if(opened)void load();});
    return {enter,leave,updateConnections};
  }
  window.BLSAccountProfile=Object.freeze({mount});
})();
