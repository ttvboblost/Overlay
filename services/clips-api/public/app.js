const pages=[...document.querySelectorAll(".page")],nav=[...document.querySelectorAll("[data-page]")];
let currentUser=null;
const $=id=>document.getElementById(id);
const appShell=document.querySelector(".app"),publicHome=$("publicHome");
const supportedLocales=["pt-BR","en","es","zh-CN","zh-TW","fr","de","it","ja","ko","ru","ar","hi"];
const localeAliases={"pt":"pt-BR","zh":"zh-CN"};
function detectLocale(){const candidates=[...(navigator.languages||[]),navigator.language||"pt-BR"];for(const raw of candidates){const value=String(raw);if(supportedLocales.includes(value))return value;const base=value.split("-")[0];if(localeAliases[base])return localeAliases[base];const match=supportedLocales.find(x=>x.toLowerCase()===base.toLowerCase());if(match)return match;}return "pt-BR";}
const translations={
"en":{"Configurações":"Settings","Preferências":"Preferences","Aparência e tema":"Appearance & theme","Aparência base":"Base appearance","Padrão do dispositivo":"Device default","Claro":"Light","Escuro":"Dark","Idioma / Language":"Language","Idioma da interface":"Interface language","Entrar":"Sign in","Criar conta":"Create account","Sair":"Sign out","Sobre":"About","Privacidade":"Privacy","Segurança":"Security","Recursos":"Features","Início":"Home","Meu painel ↗":"My dashboard ↗","Conectar Twitch ↗":"Connect Twitch ↗","Histórico de clips":"Clip history","Integrações":"Integrations","Dashboard":"Dashboard","Central de clips":"Clip center","Conectada":"Connected","Não conectada":"Not connected"},
"es":{"Configurações":"Configuración","Preferências":"Preferencias","Aparência e tema":"Apariencia y tema","Aparência base":"Apariencia base","Padrão do dispositivo":"Predeterminado del dispositivo","Claro":"Claro","Escuro":"Oscuro","Idioma / Language":"Idioma","Idioma da interface":"Idioma de la interfaz","Entrar":"Iniciar sesión","Criar conta":"Crear cuenta","Sair":"Cerrar sesión","Sobre":"Acerca de","Privacidade":"Privacidad","Segurança":"Seguridad","Recursos":"Funciones","Início":"Inicio","Meu painel ↗":"Mi panel ↗","Histórico de clips":"Historial de clips","Integrações":"Integraciones"},
"zh-CN":{"Configurações":"设置","Preferências":"偏好设置","Aparência e tema":"外观与主题","Aparência base":"基础外观","Padrão do dispositivo":"跟随设备","Claro":"浅色","Escuro":"深色","Idioma / Language":"语言","Idioma da interface":"界面语言","Entrar":"登录","Criar conta":"创建账户","Sair":"退出","Sobre":"关于","Privacidade":"隐私","Segurança":"安全","Recursos":"功能","Início":"首页","Meu painel ↗":"我的控制台 ↗","Histórico de clips":"剪辑历史","Integrações":"集成"},
"zh-TW":{"Configurações":"設定","Preferências":"偏好設定","Aparência e tema":"外觀與主題","Aparência base":"基本外觀","Padrão do dispositivo":"跟隨裝置","Claro":"淺色","Escuro":"深色","Idioma / Language":"語言","Idioma da interface":"介面語言","Entrar":"登入","Criar conta":"建立帳戶","Sair":"登出","Sobre":"關於","Privacidade":"隱私","Segurança":"安全","Recursos":"功能","Início":"首頁","Meu painel ↗":"我的控制台 ↗","Histórico de clips":"剪輯紀錄","Integrações":"整合"},
"fr":{"Configurações":"Paramètres","Preferências":"Préférences","Aparência e tema":"Apparence et thème","Aparência base":"Apparence de base","Padrão do dispositivo":"Par défaut de l’appareil","Claro":"Clair","Escuro":"Sombre","Idioma / Language":"Langue","Idioma da interface":"Langue de l’interface","Entrar":"Connexion","Criar conta":"Créer un compte","Sair":"Déconnexion","Sobre":"À propos","Privacidade":"Confidentialité","Segurança":"Sécurité","Recursos":"Fonctionnalités","Início":"Accueil","Meu painel ↗":"Mon tableau de bord ↗","Histórico de clips":"Historique des clips","Integrações":"Intégrations"},
"de":{"Configurações":"Einstellungen","Preferências":"Präferenzen","Aparência e tema":"Darstellung und Design","Aparência base":"Grunddarstellung","Padrão do dispositivo":"Gerätestandard","Claro":"Hell","Escuro":"Dunkel","Idioma / Language":"Sprache","Idioma da interface":"Oberflächensprache","Entrar":"Anmelden","Criar conta":"Konto erstellen","Sair":"Abmelden","Sobre":"Über uns","Privacidade":"Datenschutz","Segurança":"Sicherheit","Recursos":"Funktionen","Início":"Startseite","Meu painel ↗":"Mein Dashboard ↗","Histórico de clips":"Clip-Verlauf","Integrações":"Integrationen"},
"it":{"Configurações":"Impostazioni","Preferências":"Preferenze","Aparência e tema":"Aspetto e tema","Aparência base":"Aspetto base","Padrão do dispositivo":"Predefinito del dispositivo","Claro":"Chiaro","Escuro":"Scuro","Idioma / Language":"Lingua","Idioma da interface":"Lingua dell’interfaccia","Entrar":"Accedi","Criar conta":"Crea account","Sair":"Esci","Sobre":"Informazioni","Privacidade":"Privacy","Segurança":"Sicurezza","Recursos":"Funzionalità","Início":"Home","Meu painel ↗":"La mia dashboard ↗","Histórico de clips":"Cronologia clip","Integrações":"Integrazioni"},
"ja":{"Configurações":"設定","Preferências":"環境設定","Aparência e tema":"外観とテーマ","Aparência base":"基本テーマ","Padrão do dispositivo":"端末の設定に従う","Claro":"ライト","Escuro":"ダーク","Idioma / Language":"言語","Idioma da interface":"表示言語","Entrar":"ログイン","Criar conta":"アカウント作成","Sair":"ログアウト","Sobre":"概要","Privacidade":"プライバシー","Segurança":"セキュリティ","Recursos":"機能","Início":"ホーム","Meu painel ↗":"マイダッシュボード ↗","Histórico de clips":"クリップ履歴","Integrações":"連携"},
"ko":{"Configurações":"설정","Preferências":"환경설정","Aparência e tema":"모양 및 테마","Aparência base":"기본 모양","Padrão do dispositivo":"기기 기본값","Claro":"라이트","Escuro":"다크","Idioma / Language":"언어","Idioma da interface":"인터페이스 언어","Entrar":"로그인","Criar conta":"계정 만들기","Sair":"로그아웃","Sobre":"소개","Privacidade":"개인정보","Segurança":"보안","Recursos":"기능","Início":"홈","Meu painel ↗":"내 대시보드 ↗","Histórico de clips":"클립 기록","Integrações":"연동"},
"ru":{"Configurações":"Настройки","Preferências":"Параметры","Aparência e tema":"Внешний вид и тема","Aparência base":"Основной вид","Padrão do dispositivo":"Как на устройстве","Claro":"Светлая","Escuro":"Тёмная","Idioma / Language":"Язык","Idioma da interface":"Язык интерфейса","Entrar":"Войти","Criar conta":"Создать аккаунт","Sair":"Выйти","Sobre":"О проекте","Privacidade":"Конфиденциальность","Segurança":"Безопасность","Recursos":"Возможности","Início":"Главная","Meu painel ↗":"Моя панель ↗","Histórico de clips":"История клипов","Integrações":"Интеграции"},
"ar":{"Configurações":"الإعدادات","Preferências":"التفضيلات","Aparência e tema":"المظهر والسمة","Aparência base":"المظهر الأساسي","Padrão do dispositivo":"إعداد الجهاز","Claro":"فاتح","Escuro":"داكن","Idioma / Language":"اللغة","Idioma da interface":"لغة الواجهة","Entrar":"تسجيل الدخول","Criar conta":"إنشاء حساب","Sair":"تسجيل الخروج","Sobre":"حول","Privacidade":"الخصوصية","Segurança":"الأمان","Recursos":"الميزات","Início":"الرئيسية","Meu painel ↗":"لوحة التحكم ↗","Histórico de clips":"سجل المقاطع","Integrações":"التكاملات"},
"hi":{"Configurações":"सेटिंग्स","Preferências":"प्राथमिकताएँ","Aparência e tema":"रूप और थीम","Aparência base":"मूल रूप","Padrão do dispositivo":"डिवाइस डिफ़ॉल्ट","Claro":"हल्का","Escuro":"गहरा","Idioma / Language":"भाषा","Idioma da interface":"इंटरफ़ेस भाषा","Entrar":"लॉग इन","Criar conta":"खाता बनाएँ","Sair":"लॉग आउट","Sobre":"परिचय","Privacidade":"गोपनीयता","Segurança":"सुरक्षा","Recursos":"विशेषताएँ","Início":"होम","Meu painel ↗":"मेरा डैशबोर्ड ↗","Histórico de clips":"क्लिप इतिहास","Integrações":"इंटीग्रेशन"}
};
let activeLocale="pt-BR";
const originalTextNodes=new WeakMap();
function applyLanguage(locale){
 activeLocale=supportedLocales.includes(locale)?locale:"pt-BR";
 document.documentElement.lang=activeLocale;
 document.documentElement.dir=activeLocale==="ar"?"rtl":"ltr";
 const dictionary=translations[activeLocale]||{};
 const walker=document.createTreeWalker(document.body,NodeFilter.SHOW_TEXT);
 const nodes=[];while(walker.nextNode())nodes.push(walker.currentNode);
 for(const node of nodes){if(!originalTextNodes.has(node))originalTextNodes.set(node,node.nodeValue);const original=originalTextNodes.get(node);const raw=original.trim();node.nodeValue=dictionary[raw]?original.replace(raw,dictionary[raw]):original;}
 const selector=$("languageSelect");if(selector)selector.value=activeLocale;
 try{localStorage.setItem("bob-lost-clips-locale",activeLocale);}catch{}
}

function showPublicHome(){if(appShell)appShell.hidden=true;if(publicHome)publicHome.hidden=false;window.scrollTo({top:0,behavior:"smooth"});requestAnimationFrame(observeReveal);}
function showAppShell(){if(publicHome)publicHome.hidden=true;if(appShell)appShell.hidden=false;}
function showPage(id){showAppShell();window.scrollTo({top:0,behavior:"instant"});pages.forEach(p=>p.classList.toggle("show",p.id===id));nav.forEach(n=>n.classList.toggle("active",n.dataset.page===id));$("crumb").textContent=({dashboard:"Dashboard",api:"Minha API",integrations:"Integrações",history:"Histórico de clips",settings:"Configurações",about:"Sobre",privacy:"Privacidade",security:"Segurança"})[id]||"Dashboard";$("sidebar").classList.remove("open");requestAnimationFrame(observeReveal);}
nav.forEach(n=>n.addEventListener("click",()=>showPage(n.dataset.page)));
$("menu").onclick=()=>$("sidebar").classList.toggle("open");
async function api(url,options={}){const response=await fetch(url,{credentials:"same-origin",...options,headers:{"Content-Type":"application/json",...(options.headers||{})}});const data=await response.json().catch(()=>({}));if(!response.ok){const detail=data.details?.fieldErrors;const fields=detail?Object.entries(detail).flatMap(([field,errors])=>(errors||[]).map(message=>field+": "+message)).join(" · "):"";throw new Error(data.message||fields||data.error||"Não foi possível concluir.");}return data;}
async function refresh(){
 let data;
 try{data=await api("/api/me");}catch{currentUser=null;$("loginTop").hidden=false;$("logoutTop").hidden=true;$("accountStatus").innerHTML='<i class="dot"></i> Desconectado';$("publicDashboard").hidden=true;$("publicLogout").hidden=true;$("publicLogin").hidden=false;document.querySelector(".hero-actions").hidden=false;$("howRegister").hidden=false;$("bottomRegister").hidden=false;showPublicHome();return;}
 currentUser=data.user;const preferredLocale=currentUser.locale||localStorage.getItem("bob-lost-clips-locale")||detectLocale();applyLanguage(preferredLocale);if(!currentUser.locale){api("/api/preferences",{method:"PUT",body:JSON.stringify({locale:preferredLocale})}).then(()=>{currentUser.locale=preferredLocale;}).catch(()=>{});}document.querySelector(".hero-actions").hidden=true;$("howRegister").hidden=true;$("bottomRegister").hidden=true;showPage("dashboard");$("loginTop").hidden=true;$("logoutTop").hidden=false;$("accountStatus").innerHTML='<i class="dot"></i> @'+escapeHtml(currentUser.twitch_login||"Twitch");const dash=$("publicDashboard"),out=$("publicLogout");if(dash)dash.hidden=false;if(out)out.hidden=false;$("publicLogin").hidden=true;
 try{const twitch=await api("/api/auth/status");const connected=twitch.connected;document.querySelectorAll("#connectTop,#connectEmpty").forEach(b=>{b.textContent=connected?"Twitch conectada ✓":"Conectar Twitch ↗";b.disabled=false;});const status=$("dashboard").querySelector(".metric[style]");if(status)status.textContent=connected?"Conectada":"Não conectada";}catch(e){console.warn("Não foi possível carregar status Twitch:",e);}
 await loadHistory();
 await loadBotKeys();
}
function beginTwitchLogin(){location.assign("/auth/twitch");}
$("loginTop").onclick=beginTwitchLogin;
$("publicLogin").onclick=beginTwitchLogin;
$("publicDashboard").onclick=()=>showPage("dashboard");
$("publicLogout").onclick=()=>$("logoutTop").click();
$("backHome").onclick=()=>showPublicHome();
["heroRegister","howRegister","bottomRegister"].forEach(id=>{const button=$(id);if(button)button.onclick=beginTwitchLogin;});
$("heroLogin").onclick=()=>$("publicFeatures").scrollIntoView({behavior:"smooth"});
document.querySelectorAll("[data-public-page]").forEach(button=>button.addEventListener("click",()=>showPage(button.dataset.publicPage)));
document.querySelectorAll("[data-public-scroll]").forEach(link=>link.addEventListener("click",event=>{event.preventDefault();$(link.dataset.publicScroll).scrollIntoView({behavior:"smooth"});}));
$("connectTop").onclick=$("connectEmpty").onclick=beginTwitchLogin;
$("logoutTop").onclick=async()=>{try{await api("/api/logout",{method:"POST"});currentUser=null;await refresh();}catch(e){alert(e.message);}};
async function loadHistory(){try{const {clips}=await api("/api/clips");const area=$("historyArea");area.className="";area.innerHTML=clips.length?clips.map(c=>'<div class="service"><div><b>'+escapeHtml(c.display_name||c.twitch_clip_id)+'</b><div class="sub">'+escapeHtml(c.twitch_clip_id)+' · '+new Date(c.created_at).toLocaleString("pt-BR")+'</div></div><a target="_blank" rel="noopener" href="https://clips.twitch.tv/'+encodeURIComponent(c.twitch_clip_id)+'">Abrir clip ↗</a></div>').join(""):'Nenhum clip registrado ainda.';}catch(e){$("historyArea").textContent=e.message;}}
function escapeHtml(s){return String(s).replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));}
if(new URLSearchParams(location.search).get("twitch")==="connected"){history.replaceState({}, "", "/");}
refresh();

const botLabels={Nightbot:"Integração Nightbot",StreamElements:"Integração StreamElements",Wizebot:"Integração Wizebot"};
const botKeyState={};
function botEndpoint(bot){return bot==="Nightbot"?"/api/clips/nightbot":bot==="StreamElements"?"/api/clips/streamelements":"/api/clips/wizebot";}
function botCommand(bot,key){
 const endpoint=botEndpoint(bot),separator=endpoint.includes("?")?"&":"?";
 const url=location.origin+endpoint+separator+"key="+encodeURIComponent(key);
 return bot==="Wizebot"?"$urlcall("+url+",0,0)":bot==="Nightbot"?"$(urlfetch "+url+")":"$(customapi "+url+")";
}
function renderBotCard(bot){
 const target=$("bot-"+bot),button=document.querySelector('.bot-key[data-bot="'+bot+'"]');
 const toggle=document.querySelector('.bot-visibility[data-bot="'+bot+'"]');
 if(!target||!button)return;
 const state=botKeyState[bot];
 if(!state){button.textContent="Carregar API";button.disabled=true;return;}
 button.disabled=false;
 button.textContent=state.exists?"Reiniciar API":"Gerar API";
 if(state.exists&&!target.dataset.generated){
  target.innerHTML='<p class="sub"><b>API ativa.</b> A chave atual continua funcionando. Por segurança, o texto completo só é exibido no momento da criação ou reinicialização.</p><p class="sub">Identificação: <code>'+escapeHtml(state.prefix||"Chave cadastrada")+'</code></p>';
 }
 if(toggle){
  const hidden=localStorage.getItem("bobclip-hide-"+bot)==="1";
  target.hidden=hidden;
  toggle.textContent=hidden?"Mostrar API":"Ocultar API";
 }
}
async function loadBotKeys(){
 try{
  const {keys}=await api("/api/keys");
  for(const bot of Object.keys(botLabels)){
   const key=keys.find(item=>item.label===botLabels[bot]);
   botKeyState[bot]=key?{exists:true,prefix:key.key_prefix,createdAt:key.created_at}:{exists:false};
   renderBotCard(bot);
  }
 }catch(error){console.warn("Não foi possível carregar as integrações:",error);}
}
document.querySelectorAll(".bot-key").forEach(button=>button.addEventListener("click",async()=>{
 const bot=button.dataset.bot,target=$("bot-"+bot);
 if(!currentUser){beginTwitchLogin();return;}
 if(button.disabled)return;
 const exists=Boolean(botKeyState[bot]?.exists);
 if(exists&&!confirm("Reiniciar a API do "+bot+"? A chave antiga será invalidada e você precisará atualizar o comando salvo nesse bot. As outras integrações não serão afetadas."))return;
 if(!exists&&!confirm("Gerar a API do "+bot+" agora?"))return;
 button.disabled=true;button.textContent=exists?"Reiniciando...":"Gerando...";
 try{
  const twitch=await api("/api/auth/status");
  if(!twitch.connected)throw new Error("Conecte sua conta Twitch antes de gerar ou reiniciar esta API.");
  const body={label:botLabels[bot]};
  const result=await api(exists?"/api/keys/reset":"/api/keys",{method:"POST",body:JSON.stringify(body)});
  botKeyState[bot]={exists:true,prefix:result.apiKey?.key_prefix};
  const apiLine=botCommand(bot,result.key);
  target.hidden=false;
  target.dataset.generated="1";
  target.innerHTML='<p class="sub"><b>API pronta.</b> Copie esta linha e atualize o comando do seu bot. Esta é a única exibição da chave completa.</p><div class="field"><label>API completa para copiar</label><input readonly class="bot-api-line" aria-label="API completa para copiar"></div><button class="btn primary copy-api-line">Copiar API completa</button>';
  target.querySelector(".bot-api-line").value=apiLine;
  target.querySelector(".copy-api-line").onclick=()=>navigator.clipboard.writeText(apiLine).then(()=>alert("API completa copiada. Guarde-a em local seguro."));
  localStorage.removeItem("bobclip-hide-"+bot);
  const toggle=document.querySelector('.bot-visibility[data-bot="'+bot+'"]');if(toggle)toggle.textContent="Ocultar API";
  button.textContent="Reiniciar API";
 }catch(e){alert(e.message);button.textContent=exists?"Reiniciar API":"Tentar novamente";}
 finally{button.disabled=false;}
}));
document.querySelectorAll(".bot-visibility").forEach(button=>button.addEventListener("click",()=>{
 const bot=button.dataset.bot,target=$("bot-"+bot);
 const hidden=!target.hidden;
 target.hidden=hidden;
 localStorage.setItem("bobclip-hide-"+bot,hidden?"1":"0");
 button.textContent=hidden?"Mostrar API":"Ocultar API";
}));
// Instalação PWA: não intercepta APIs nem guarda respostas privadas em cache.
let deferredInstallPrompt=null;
const installButton=$("installApp");
window.addEventListener("beforeinstallprompt",event=>{
 event.preventDefault();
 deferredInstallPrompt=event;
 if(installButton)installButton.hidden=false;
});
window.addEventListener("appinstalled",()=>{
 deferredInstallPrompt=null;
 if(installButton)installButton.hidden=true;
});
if(installButton)installButton.addEventListener("click",async()=>{
 if(!deferredInstallPrompt){
  alert("Para instalar: abra o menu do navegador e escolha 'Instalar aplicativo' ou 'Adicionar à tela inicial'.");
  return;
 }
 deferredInstallPrompt.prompt();
 await deferredInstallPrompt.userChoice;
 deferredInstallPrompt=null;
 installButton.hidden=true;
});
if("serviceWorker" in navigator && location.protocol==="https:"){
 window.addEventListener("load",()=>navigator.serviceWorker.register("/sw.js",{scope:"/"}).catch(error=>console.warn("PWA indisponível:",error)));
}


// Carrossel da seção Sobre.
(()=>{
 const track=$("galleryTrack"),dots=[...document.querySelectorAll("#galleryDots button")];
 if(!track)return;
 let index=0;
 const render=()=>{track.style.transform="translateX(-"+(index*100)+"%)";dots.forEach((dot,i)=>dot.classList.toggle("active",i===index));};
 $("galleryPrev").addEventListener("click",()=>{index=(index+2)%3;render();});
 $("galleryNext").addEventListener("click",()=>{index=(index+1)%3;render();});
 dots.forEach((dot,i)=>dot.addEventListener("click",()=>{index=i;render();}));
 let startX=null;
 track.addEventListener("pointerdown",e=>{if(e.pointerType==="mouse"&&e.button!==0)return;startX=e.clientX;});
 track.addEventListener("pointerup",e=>{if(startX===null)return;const delta=e.clientX-startX;startX=null;if(Math.abs(delta)>38){index=(index+(delta<0?1:2))%3;render();}});
 track.addEventListener("pointercancel",()=>{startX=null;});
})();

// Scroll Reveal acessível e respeitando a preferência por movimento reduzido.
let revealObserver=null;
function observeReveal(){
 const targets=document.querySelectorAll(".page.show .reveal-on-scroll, #publicHome:not([hidden]) .reveal-on-scroll");
 if(window.matchMedia("(prefers-reduced-motion: reduce)").matches){targets.forEach(el=>el.classList.add("revealed"));return;}
 if(!("IntersectionObserver" in window)){targets.forEach(el=>el.classList.add("revealed"));return;}
 if(!revealObserver)revealObserver=new IntersectionObserver(entries=>entries.forEach(entry=>{if(entry.isIntersecting){entry.target.classList.add("revealed");revealObserver.unobserve(entry.target);}}),{root:null,threshold:.04,rootMargin:"0px 0px -24px 0px"});
 targets.forEach(el=>{if(!el.classList.contains("revealed"))revealObserver.observe(el);});
}

// Aparência base escolhida pelo usuário; temas comemorativos são automáticos e temporários.
const themeSelect=$("themeSelect"),themeDescription=$("themeDescription"),seasonStatus=$("seasonStatus");
const themePreferenceKey="bob-lost-clips-theme";
const pad2=n=>String(n).padStart(2,"0");
const localDate=(year,month,day)=>new Date(year,month-1,day);
const easterSunday=year=>{
 const a=year%19,b=Math.floor(year/100),c=year%100,d=Math.floor(b/4),e=b%4,f=Math.floor((b+8)/25),g=Math.floor((b-f+1)/3);
 const h=(19*a+b-d-g+15)%30,i=Math.floor(c/4),k=c%4,l=(32+2*e+2*i-h-k)%7,m=Math.floor((a+11*h+22*l)/451);
 const month=Math.floor((h+l-7*m+114)/31),day=((h+l-7*m+114)%31)+1;
 return localDate(year,month,day);
};
const addDays=(date,days)=>{const result=new Date(date);result.setDate(result.getDate()+days);return result;};
const nthWeekday=(year,month,weekday,nth)=>{
 const first=localDate(year,month,1);
 return localDate(year,month,1+((7+weekday-first.getDay())%7)+(nth-1)*7);
};
const seasonalCalendar=year=>{
 const easter=easterSunday(year),carnivalSaturday=addDays(easter,-50),carnivalTuesday=addDays(easter,-47);
 const corpus=addDays(easter,60);
 const day=(date)=>date.getDate(),month=(date)=>date.getMonth()+1;
 const fixed=(name,label,emoji,start,end,color)=>({name,label,emoji,start:localDate(year,start[0],start[1]),end:localDate(year,end[0],end[1]),color});
 return [
  fixed("newyear","Ano Novo","🎆",[1,1],[1,3],"#18345b"),
  {name:"carnival",label:"Carnaval",emoji:"🎭",start:carnivalSaturday,end:carnivalTuesday,color:"#50216f"},
  {name:"easter",label:"Páscoa",emoji:"🐣",start:addDays(easter,-2),end:easter,color:"#554080"},
  fixed("labor","Dia do Trabalhador","🛠️",[4,30],[5,2],"#254c65"),
  {name:"mothers",label:"Dia das Mães",emoji:"🌷",start:addDays(nthWeekday(year,5,0,2),-1),end:addDays(nthWeekday(year,5,0,2),1),color:"#7a3458"},
  fixed("valentines","Dia dos Namorados","❤️",[6,10],[6,13],"#702c4b"),
  fixed("saojoao","São João e Festas Juninas","🔥",[6,19],[6,25],"#78451e"),
  {name:"fathers",label:"Dia dos Pais",emoji:"👔",start:addDays(nthWeekday(year,8,0,2),-1),end:addDays(nthWeekday(year,8,0,2),1),color:"#24506a"},
  fixed("halloween","Halloween","🎃",[10,25],[10,31],"#633b19"),
  fixed("christmas","Natal","🎄",[12,1],[12,25],"#16452e"),
  {name:"newyear",label:"Ano Novo",emoji:"🎆",start:localDate(year,12,26),end:localDate(year+1,1,3),color:"#18345b"}
 ];
};
function activeSeason(now=new Date()){
 const today=localDate(now.getFullYear(),now.getMonth()+1,now.getDate()).getTime();
 for(const year of [now.getFullYear()-1,now.getFullYear(),now.getFullYear()+1]){
  const season=seasonalCalendar(year).find(item=>today>=item.start.getTime()&&today<=item.end.getTime());
  if(season)return season;
 }
 return null;
}
let savedTheme="system";
try{savedTheme=localStorage.getItem(themePreferenceKey)||"system";}catch{}
if(!["system","light","dark"].includes(savedTheme))savedTheme="system";
function applyTheme(){
 const season=activeSeason();
 const deviceLight=window.matchMedia?.("(prefers-color-scheme: light)").matches;
 const base=savedTheme==="system"?(deviceLight?"light":"dark"):savedTheme;
 const active=season?.name||base;
 document.documentElement.dataset.theme=active;
 if(themeSelect)themeSelect.value=savedTheme;
 if(themeDescription){
  themeDescription.textContent=season
   ? season.emoji+" "+season.label+" está ativo automaticamente até "+season.end.toLocaleDateString("pt-BR")+". Depois, o tema escolhido em Aparência base volta sozinho."
   : "Nenhuma edição comemorativa ativa agora. A próxima edição entra automaticamente pelo calendário.";
 }
 if(seasonStatus){seasonStatus.dataset.active=season?"true":"false";}
 const meta=document.querySelector('meta[name="theme-color"]');
 if(meta)meta.content=active==="light"?"#f3f6fb":season?.color||"#0b1020";
}
if(themeSelect)themeSelect.addEventListener("change",()=>{
 savedTheme=themeSelect.value;
 try{localStorage.setItem(themePreferenceKey,savedTheme);}catch{}
 applyTheme();
});
const publicTheme=$("publicTheme");
if(publicTheme)publicTheme.addEventListener("click",()=>{
 const choices=["system","light","dark"];
 savedTheme=choices[(choices.indexOf(savedTheme)+1)%choices.length];
 try{localStorage.setItem(themePreferenceKey,savedTheme);}catch{}
 applyTheme();
});
window.matchMedia?.("(prefers-color-scheme: light)").addEventListener?.("change",()=>{if(savedTheme==="system")applyTheme();});
document.addEventListener("visibilitychange",()=>{if(!document.hidden)applyTheme();});
applyTheme();
const languageSelect=$("languageSelect");
if(languageSelect){
 languageSelect.addEventListener("change",async()=>{
  const locale=languageSelect.value;applyLanguage(locale);
  if(currentUser){try{await api("/api/preferences",{method:"PUT",body:JSON.stringify({locale})});currentUser.locale=locale;}catch(e){console.error("Não foi possível salvar o idioma:",e);}}
 });
}
if(!currentUser)applyLanguage(localStorage.getItem("bob-lost-clips-locale")||detectLocale());

observeReveal();
