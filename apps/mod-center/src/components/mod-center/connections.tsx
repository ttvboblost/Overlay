import { useEffect, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { Plus, Cable, Unplug, RefreshCw, LockKeyhole, ExternalLink } from 'lucide-react';
import { Heading } from './dashboard';
import { PlatformIcon } from './brand';
import { Button } from '@/components/ui/button';
import { startTwitchConnect, completeTwitchConnect, disconnectTwitch, testTwitch } from '@/lib/mod-center/twitch.functions';
import { startYouTubeConnect, testYouTube, disconnectYouTube } from '@/lib/mod-center/youtube.functions';
import { runOAuth } from '@/lib/mod-center/oauth-client';
import { toast } from 'sonner';
import { createStudioIntegration, listStudioIntegrations, revokeStudioIntegration } from '@/lib/mod-center/studio-integration.functions';
import type { Workspace } from '@/lib/mod-center/queries';
export function ConnectionsPage({data}:{data:Workspace}){
 const [pending,setPending]=useState<string|null>(null);const qc=useQueryClient();
 const [studioTokens,setStudioTokens]=useState<Awaited<ReturnType<typeof listStudioIntegrations>>>([]);
 const [studioPending,setStudioPending]=useState(false);
 const [studioOneTimeToken,setStudioOneTimeToken]=useState('');
 const studioParams=typeof window!=='undefined'?new URLSearchParams(window.location.search):new URLSearchParams();
 const studioTargetOrigin=studioParams.get('origin')??'';const studioNonce=studioParams.get('nonce')??'';
 const isStudioPopup=studioParams.get('studioConnect')==='1';
 const allowedStudioOrigin='https://bob-lost-studio.onrender.com';
 useEffect(()=>{listStudioIntegrations().then(setStudioTokens).catch(()=>toast.error('Não foi possível carregar as conexões do Studio.'));},[]);
 async function authorizeStudio(){
  if(studioTargetOrigin!==allowedStudioOrigin||! /^[A-Za-z0-9_-]{20,80}$/.test(studioNonce)){toast.error('Abra esta autorização pelo botão de conexão no BOB LOST STUDIO.');return;}
  setStudioPending(true);
  try{
   const result=await createStudioIntegration({data:{label:'BOB LOST STUDIO'}});
   let acknowledged=false;
   if(window.opener){
    acknowledged=await new Promise<boolean>(resolve=>{
     const timeout=window.setTimeout(()=>{window.removeEventListener('message',onAck);resolve(false);},2500);
     const onAck=(event:MessageEvent)=>{
      if(event.origin!==allowedStudioOrigin||event.source!==window.opener||event.data?.type!=='BOB_LOST_STUDIO_INTEGRATION_ACK'||event.data?.nonce!==studioNonce)return;
      window.clearTimeout(timeout);window.removeEventListener('message',onAck);resolve(true);
     };
     window.addEventListener('message',onAck);
     window.opener.postMessage({type:'BOB_LOST_STUDIO_INTEGRATION',nonce:studioNonce,token:result.token,scopes:result.scopes,expiresAt:result.expiresAt},allowedStudioOrigin);
    });
   }
   await listStudioIntegrations().then(setStudioTokens);
   if(acknowledged){toast.success('BOB LOST STUDIO conectado.');window.setTimeout(()=>window.close(),350);}
   else{setStudioOneTimeToken(result.token);toast.info('Copie o token e cole no BOB LOST STUDIO para concluir a conexão.');}
  }catch(error){toast.error(error instanceof Error?error.message:'Não foi possível autorizar o Studio.');}
  finally{setStudioPending(false);}
 }
 async function revokeStudio(id:string){if(!window.confirm('Revogar esta conexão com o BOB LOST STUDIO?'))return;setStudioPending(true);try{await revokeStudioIntegration({data:{id}});await listStudioIntegrations().then(setStudioTokens);toast.success('Conexão revogada.');}catch(error){toast.error(error instanceof Error?error.message:'Não foi possível revogar a conexão.');}finally{setStudioPending(false);}}
 async function connect(platform:string){setPending(platform);try{if(platform==='twitch'){await runOAuth(()=>startTwitchConnect(),code=>completeTwitchConnect({data:{code}}),'twitch');toast.success('Twitch conectada com sucesso.');}else{await runOAuth(()=>startYouTubeConnect(),()=>testYouTube(),'youtube');toast.success('YouTube conectado com sucesso.');}await qc.invalidateQueries({queryKey:['mod-workspace']});}catch(error){toast.error(error instanceof Error?error.message:'Não foi possível conectar.');}finally{setPending(null);}}
 async function disconnect(platform:string){if(!window.confirm(`Desconectar sua conta ${platform==='twitch'?'Twitch':'YouTube'} do MOD CENTER?`))return;setPending(platform);try{if(platform==='twitch')await disconnectTwitch();else await disconnectYouTube();await qc.invalidateQueries({queryKey:['mod-workspace']});toast.success('Conta desconectada.');}catch(error){toast.error(error instanceof Error?error.message:'Falha ao desconectar.');}finally{setPending(null);}}
 async function test(platform:string){setPending(platform);try{if(platform==='twitch')await testTwitch();else await testYouTube();toast.success('Conexão verificada pela API oficial.');}catch(error){toast.error(error instanceof Error?error.message:'Falha ao verificar a conexão.');}finally{setPending(null);}}
 return <><Heading title="Conexões" subtitle="Conecte suas contas e reúna suas transmissões em um só lugar."/><div className="notice"><LockKeyhole size={18}/>Cada plataforma solicita sua própria autorização. Nenhuma conexão é ativada sem o seu consentimento.</div>{isStudioPopup&&<section className="settings-section"><h2 className="font-semibold mb-2">Autorizar BOB LOST STUDIO</h2><p className="subtitle mb-4">O Studio poderá listar, adicionar, editar, favoritar, ordenar e remover seus canais; ler o histórico e o chat ao vivo; enviar e excluir mensagens; consultar o status das transmissões; visualizar eventos e atualizar preferências e perfil. As permissões ampliadas são concedidas somente após esta autorização e podem ser revogadas aqui.</p><Button onClick={authorizeStudio} disabled={studioPending}>{studioPending?'Autorizando…':'Autorizar conexão segura'}</Button>{studioOneTimeToken&&<div className="grid gap-2 mt-4"><p className="subtitle">O navegador não manteve a janela de origem. Copie este token e cole-o no campo de conexão manual do Studio. Ele aparece apenas uma vez.</p><textarea readOnly value={studioOneTimeToken} rows={3} className="w-full rounded-md border bg-background p-3 font-mono text-xs" onFocus={event=>event.currentTarget.select()}/><Button variant="outline" onClick={async()=>{try{await navigator.clipboard.writeText(studioOneTimeToken);toast.success('Token copiado.');}catch{toast.info('Toque no campo do token e escolha Copiar.');}}}>Copiar token</Button></div>}</section>}<section className="settings-section"><h2 className="font-semibold mb-2">Integração BOB LOST STUDIO</h2><p className="subtitle mb-4">{isStudioPopup?'Confirme a autorização acima para concluir o pareamento.':'Conecte pelo botão MOD CENTER na aba Conexões do BOB LOST STUDIO. Cada conexão possui chave própria e pode ser revogada aqui.'}</p><div className="grid gap-3">{studioTokens.map(item=><div className="platform-card" key={item.id}><div className="flex items-center justify-between gap-3"><div><strong>{item.label}</strong><p className="subtitle">Token {item.token_prefix} • expira {new Date(item.expires_at).toLocaleDateString('pt-BR')}</p><p className="subtitle">{item.revoked_at?'Revogada':Date.parse(item.expires_at)<=Date.now()?'Expirada':'Ativa'}{item.last_used_at?' • último uso '+new Date(item.last_used_at).toLocaleString('pt-BR'):''}</p></div>{!item.revoked_at&&Date.parse(item.expires_at)>Date.now()&&<Button variant="outline" onClick={()=>revokeStudio(item.id)} disabled={studioPending}><Unplug/>Revogar</Button>}</div></div>)}{studioTokens.length===0&&<p className="subtitle">Nenhuma conexão com o Studio criada.</p>}</div></section><div className="platform-grid">{(['twitch','youtube'] as const).map(platform=>{const connection=data.connections.find(c=>c.platform===platform);return <article className="platform-card" key={platform}><div className="platform-top"><PlatformIcon platform={platform}/><span className="status-badge"><span className={`status-dot ${connection?'success':''}`}/>{connection?'Conectada':'Não conectada'}</span></div><h3>{platform==='twitch'?'Twitch':'YouTube'}</h3><p>{connection?.account_name??'Nenhuma conta conectada'}</p><div className="subtitle mb-6">{platform==='twitch'?'Chat ao vivo e moderação com autorização da Twitch.':'Autorização independente para sua conta e transmissões do YouTube.'}</div>{connection?<div className="flex flex-wrap gap-2"><Button variant="outline" onClick={()=>test(platform)} disabled={pending!==null}><RefreshCw/>Testar conexão</Button><Button variant="outline" onClick={()=>disconnect(platform)} disabled={pending!==null}><Unplug/>Desconectar</Button><Button variant="ghost" onClick={()=>connect(platform)} disabled={pending!==null}>Reconectar</Button></div>:<Button className="platform-connect" variant="outline" onClick={()=>connect(platform)} disabled={pending!==null}><Plus/>{pending===platform?'Aguardando autorização…':`Conectar ${platform==='twitch'?'Twitch':'YouTube'}`}</Button>}</article>})}</div>{data.isAdmin&&<section className="settings-section"><h2 className="font-semibold mb-3 flex gap-2 items-center"><Cable size={17}/>Configuração das plataformas</h2><p className="subtitle mb-4">Credenciais gerenciadas exclusivamente em configuração segura.</p><Button variant="outline" asChild><Link to="/configuracoes/credenciais">Credenciais de API<ExternalLink/></Link></Button></section>}</>
}
