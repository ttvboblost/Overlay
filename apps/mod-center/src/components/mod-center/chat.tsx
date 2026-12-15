import { useEffect, useState } from 'react';
import { Link } from '@tanstack/react-router';
import { useQueryClient } from '@tanstack/react-query';
import { Search, MessagesSquare, Cable, Send, Pause, Play, AlertTriangle } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Heading, EmptyState } from './dashboard';
import { fromRow, parseTwitchMessage, isRelevant, sendLimit, sendPlatforms, type LiveMessage, type SendTarget } from '@/lib/mod-center/chat';
import { sendTwitchMessage, deleteTwitchMessage } from '@/lib/mod-center/twitch.functions';
import { getYouTubeChat, sendYouTubeMessage, deleteYouTubeMessage } from '@/lib/mod-center/youtube.functions';
import { getChannelMessages, recordTwitchMessages } from '@/lib/mod-center/chat.functions';
import type { Workspace } from '@/lib/mod-center/queries';
import { toast } from 'sonner';
import { ChatFeed } from './chat-feed';
import type { Channel } from '@/lib/mod-center/channels.queries';
import type { LiveDetails } from '@/lib/mod-center/channels';
const label=(p:'twitch'|'youtube')=>p==='twitch'?'Twitch':'YouTube';
function mergeMessages(previous:LiveMessage[],incoming:LiveMessage[]){const merged=new Map(previous.map(m=>[`${m.platform}:${m.id}`,m]));for(const m of incoming)merged.set(`${m.platform}:${m.id}`,m);return Array.from(merged.values()).sort((a,b)=>a.time.localeCompare(b.time)).slice(-500);}
export function ChatPage({data,twitchChannel,youtubeChannel,youtubeLive,embedded=false}:{data:Workspace;twitchChannel?:Channel;youtubeChannel?:Channel;youtubeLive?:LiveDetails;embedded?:boolean}){
 const scoped=Boolean(twitchChannel||youtubeChannel);
 const [messages,setMessages]=useState<LiveMessage[]>(()=>scoped?[]:data.messages.map(fromRow).reverse());
 const [filter,setFilter]=useState('all');const [search,setSearch]=useState('');const [text,setText]=useState('');const [paused,setPaused]=useState(false);const [pending,setPending]=useState(false);const [twStatus,setTwStatus]=useState('');const [ytStatus,setYtStatus]=useState('');const [error,setError]=useState('');const qc=useQueryClient();
 const isConnected=(p:'twitch'|'youtube')=>data.connections.some(c=>c.platform===p&&c.status==='connected');
 const twitch=scoped?twitchChannel?.login:data.connections.find(c=>c.platform==='twitch')?.account_name;
 const youtube=scoped?Boolean(youtubeChannel&&youtubeLive?.status==='live'&&youtubeLive.chatId):data.connections.some(c=>c.platform==='youtube');
 const twitchId=twitchChannel?.id;const youtubeId=youtubeChannel?.id;const videoId=youtubeLive?.videoId;
 const canSend=(p:'twitch'|'youtube')=>isConnected(p)&&(!scoped||(p==='twitch'?Boolean(twitchChannel):Boolean(youtubeChannel&&youtubeLive?.chatId)));
 const options:SendTarget[]=[...(canSend('twitch')?['twitch' as const]:[]),...(canSend('youtube')?['youtube' as const]:[]),...(canSend('twitch')&&canSend('youtube')?['both' as const]:[])];
 const [target,setTarget]=useState<SendTarget>(options.includes('both')?'both':options[0]??'twitch');
 const activeTarget=options.includes(target)?target:options[0];
 const targetFor=(p:'twitch'|'youtube')=>p==='twitch'?(twitchId?{channelId:twitchId}:{}):{...(youtubeId?{channelId:youtubeId}:{}),...(videoId?{videoId}:{})};
 useEffect(()=>{
  const ids=[twitchId,youtubeId].filter((x):x is string=>Boolean(x));if(!ids.length)return;let active=true;setError('');
  void Promise.all(ids.map(id=>getChannelMessages({data:{id}}))).then(lists=>{if(!active)return;const stored=lists.flat().map(fromRow);setMessages(previous=>mergeMessages(stored,previous));}).catch(err=>{if(active)setError(err instanceof Error?err.message:'Não foi possível carregar o histórico do canal.');});
  return()=>{active=false;};
 },[twitchId,youtubeId]);
 useEffect(()=>{
  if(!twitch||paused)return;let mounted=true;const socket=new WebSocket('wss://irc-ws.chat.twitch.tv:443');const queue:LiveMessage[]=[];
  socket.onopen=()=>{socket.send('CAP REQ :twitch.tv/tags twitch.tv/commands');socket.send(`NICK justinfan${Math.floor(Math.random()*900000)+100000}`);socket.send(`JOIN #${twitch.toLowerCase()}`);setTwStatus('Twitch conectando');};
  socket.onmessage=event=>{for(const line of String(event.data).split('\r\n')){if(line.startsWith('PING'))socket.send(line.replace('PING','PONG'));if(line.includes(' JOIN ')||line.includes('ROOMSTATE'))setTwStatus('Twitch conectado');const message=parseTwitchMessage(line);if(message&&mounted){queue.push(message);setMessages(previous=>mergeMessages(previous,[message]));}}};
  socket.onerror=()=>{if(mounted)setError('Falha na conexão com o chat Twitch.');};socket.onclose=()=>{if(mounted)setTwStatus('Twitch desconectado');};
  const persist=window.setInterval(()=>{if(!queue.length)return;const batch=queue.splice(0,100);recordTwitchMessages({data:{messages:batch,...(twitchId?{channelId:twitchId}:{})}}).then(()=>qc.invalidateQueries({queryKey:['mod-workspace']})).catch(()=>{if(mounted)setError('O histórico Twitch não pôde ser registrado.');});},3000);
  return()=>{mounted=false;window.clearInterval(persist);socket.close();setTwStatus('');};
 },[twitch,paused,qc,twitchId]);
 useEffect(()=>{
  if(!youtube||paused)return;let mounted=true;let timer:number|undefined;let pageToken='';
  async function poll(){try{const result=await getYouTubeChat({data:{...(pageToken?{pageToken}:{}),...(youtubeId?{channelId:youtubeId}:{}),...(videoId?{videoId}:{})}});if(!mounted)return;setYtStatus(result.live?'YouTube conectado':'YouTube sem transmissão ao vivo');if(result.messages.length){setMessages(previous=>mergeMessages(previous,result.messages));qc.invalidateQueries({queryKey:['mod-workspace']});}pageToken=result.nextPageToken;timer=window.setTimeout(poll,result.pollingIntervalMillis);}catch(err){if(mounted)setError(err instanceof Error?err.message:'Não foi possível carregar o chat YouTube.');}}
  void poll();return()=>{mounted=false;if(timer!==undefined)window.clearTimeout(timer);setYtStatus('');};
 },[youtube,paused,qc,youtubeId,videoId]);
 async function send(){if(!text.trim()||!activeTarget)return;setPending(true);try{const platforms=sendPlatforms(activeTarget);const results=await Promise.allSettled(platforms.map(p=>p==='twitch'?sendTwitchMessage({data:{message:text,...targetFor('twitch')}}):sendYouTubeMessage({data:{message:text,...targetFor('youtube')}})));const ok=platforms.filter((_,i)=>results[i]?.status==='fulfilled');const failed=platforms.filter((_,i)=>results[i]?.status==='rejected');if(ok.length)toast.success(`Envio confirmado: ${ok.map(label).join(' e ')}.`);for(const p of failed){const r=results[platforms.indexOf(p)];const reason=r?.status==='rejected'&&r.reason instanceof Error?r.reason.message:'O envio não foi confirmado.';toast.error(`${label(p)}: ${reason}`);}if(!failed.length)setText('');}finally{setPending(false);}}
 async function remove(message:LiveMessage){if(!window.confirm(`Excluir a mensagem de ${message.author} na plataforma?`))return;try{if(message.platform==='twitch')await deleteTwitchMessage({data:{messageId:message.id,...targetFor('twitch')}});else await deleteYouTubeMessage({data:{messageId:message.id,...targetFor('youtube')}});setMessages(previous=>previous.filter(m=>m.id!==message.id));qc.invalidateQueries({queryKey:['mod-workspace']});toast.success('Mensagem excluída na plataforma.');}catch(err){toast.error(err instanceof Error?err.message:'A exclusão não foi permitida.');}}
 const filtered=messages.filter(m=>(filter==='all'||(filter==='relevant'?isRelevant(m,data.preferences):m.platform===filter))&&`${m.author} ${m.content}`.toLowerCase().includes(search.toLowerCase()));
 const status=[twStatus,ytStatus].filter(Boolean).join(' · ')||'Aguardando conexão';
 const limit=activeTarget?sendLimit(activeTarget):500;
 return <>{!embedded&&<Heading title="Chat ao vivo" subtitle="Mensagens das suas plataformas, reunidas em tempo real."/>}<div className="toolbar"><div className="segment">{['all','twitch','youtube','relevant'].map(f=><Button key={f} variant="ghost" size="sm" className={filter===f?'selected':''} onClick={()=>setFilter(f)}>{f==='all'?'Todos':f==='relevant'?'Relevantes':f==='twitch'?'Twitch':'YouTube'}</Button>)}</div><div className="flex gap-2"><div className="relative"><Search className="absolute left-3 top-3 text-muted-foreground" size={14}/><Input aria-label="Buscar mensagens" placeholder="Buscar mensagens…" value={search} onChange={e=>setSearch(e.target.value)} className="pl-9"/></div><Button variant="outline" size="icon" title={paused?'Retomar chat':'Pausar recebimento'} aria-label={paused?'Retomar chat':'Pausar chat'} onClick={()=>setPaused(!paused)}>{paused?<Play/>:<Pause/>}</Button></div></div>{error&&<div className="notice" role="alert"><AlertTriangle size={18}/>{error}</div>}
 {filtered.length?<ChatFeed messages={filtered} preferences={data.preferences} onRemove={message=>void remove(message)} canModerate={options.length>0}/>:<EmptyState icon={MessagesSquare} title={data.connections.length?'Aguardando mensagens':'Seu chat começa por uma conexão'} description={data.connections.length?'As mensagens reais das plataformas conectadas aparecerão aqui.':'Conecte uma plataforma para acompanhar o chat da sua transmissão.'}><Button asChild variant="outline"><Link to="/conexoes"><Cable/>Gerenciar conexões</Link></Button></EmptyState>}
 <div className="chat-composer"><form className="flex gap-3 flex-wrap" onSubmit={e=>{e.preventDefault();void send();}}><select aria-label="Plataforma de envio" value={activeTarget??''} onChange={e=>setTarget(e.target.value as SendTarget)} disabled={!options.length} className="chat-select">{options.map(o=><option key={o} value={o}>{o==='both'?'Ambas (Twitch + YouTube)':label(o)}</option>)}{!options.length&&<option value="">Sem plataforma disponível</option>}</select><Input aria-label="Nova mensagem" value={text} onChange={e=>setText(e.target.value.slice(0,limit))} placeholder={activeTarget==='both'?'Aviso para os dois chats…':'Escreva uma mensagem…'} maxLength={limit} disabled={!options.length} className="flex-1 min-w-40"/><Button type="submit" disabled={!options.length||!text.trim()||pending} aria-label="Enviar mensagem"><Send/>Enviar</Button></form><div className="subtitle mt-3 flex gap-2 items-center"><span className="status-dot"/>{paused?'Recebimento pausado':status}<span className="ml-auto">{text.length}/{limit}</span></div></div>
 </>
}
