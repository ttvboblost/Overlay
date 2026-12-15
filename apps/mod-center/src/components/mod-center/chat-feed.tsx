import { useLayoutEffect, useRef, useState } from 'react';
import { Trash2, ArrowDown } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { eventLabel, isRelevant, type LiveMessage } from '@/lib/mod-center/chat';
import { isAtChatEnd } from '@/lib/mod-center/channels';
export function ChatFeed({messages,preferences,onRemove,canModerate=true}:{messages:LiveMessage[];preferences:{highlight_links:boolean;highlight_caps:boolean};onRemove:(m:LiveMessage)=>void;canModerate?:boolean}) {
 const feed=useRef<HTMLDivElement>(null);const following=useRef(true);const last=useRef('');const [unread,setUnread]=useState(false);
 const newest=messages.at(-1);const marker=newest?`${newest.platform}:${newest.id}`:'';
 useLayoutEffect(()=>{const el=feed.current;if(!el)return;if(following.current)el.scrollTop=el.scrollHeight;else if(last.current&&last.current!==marker)setUnread(true);last.current=marker;},[marker,messages.length]);
 function goToEnd(){const el=feed.current;if(!el)return;el.scrollTop=el.scrollHeight;following.current=true;setUnread(false);}
 return <div className="chat-feed-wrap"><div className="chat-feed" ref={feed} role="log" aria-label="Mensagens do chat" onScroll={()=>{const el=feed.current;if(!el)return;following.current=isAtChatEnd(el.scrollTop,el.clientHeight,el.scrollHeight);if(following.current)setUnread(false);}}>{messages.map(message=><div key={`${message.platform}:${message.id}`} className={`chat-message ${isRelevant(message,preferences)?'relevant':''} ${message.kind&&message.kind!=='chat'?`chat-event chat-event-${message.kind}`:''}`}>{eventLabel(message)&&<div className="chat-event-label">{eventLabel(message)}</div>}<div className="chat-message-head"><span className={message.platform==='twitch'?'text-twitch':'text-youtube'}>{message.platform==='twitch'?'Twitch':'YouTube'}</span><strong>{message.author}</strong><time>{new Date(message.time).toLocaleTimeString('pt-BR',{hour:'2-digit',minute:'2-digit'})}</time>{canModerate&&<Button variant="ghost" size="icon" title="Excluir mensagem" aria-label={`Excluir mensagem de ${message.author}`} onClick={()=>onRemove(message)}><Trash2 size={14}/></Button>}</div><p>{message.content}</p></div>)}</div>{unread&&<Button variant="secondary" size="sm" className="chat-unread" onClick={goToEnd}><ArrowDown size={14}/>Novas mensagens ↓</Button>}</div>;
}
