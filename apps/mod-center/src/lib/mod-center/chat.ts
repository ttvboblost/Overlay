export type MessageKind='chat'|'reward'|'highlighted'|'superchat'|'supersticker'|'subscription'|'membership';
export type LiveMessage={id:string;platform:'twitch'|'youtube';author:string;content:string;time:string;kind?:MessageKind|undefined;eventTitle?:string|null|undefined;amount?:string|null|undefined};
function unescapeTag(value:string){return value.replace(/\\([s:rn\\])/g,(_,c:string)=>({s:' ',':':';',r:'\r',n:'\n','\\':'\\'}[c]??c));}
function parseTags(raw:string){const tags:Record<string,string>={};for(const entry of raw.split(';')){const index=entry.indexOf('=');if(index>=0)tags[entry.slice(0,index)]=unescapeTag(entry.slice(index+1));}return tags;}
export function parseTwitchMessage(line:string):LiveMessage|null{
 const match=line.match(/^@([^ ]+) :([^! ]+)(?:![^ ]+)? (PRIVMSG|USERNOTICE) #[a-z0-9_]+(?: :(.*))?$/i);if(!match)return null;
 const [,rawTags,login,command,body]=match;if(!rawTags||!login)return null;const tags=parseTags(rawTags);
 const id=tags['id'];const sent=Number(tags['tmi-sent-ts']);if(!id||!Number.isFinite(sent)||sent<=0)return null;
 const base={id,platform:'twitch' as const,author:tags['display-name']||tags['login']||login,time:new Date(sent).toISOString()};
 if(command?.toUpperCase()==='USERNOTICE'){const system=tags['system-msg']||'';const content=body||system;if(!content)return null;return {...base,content,kind:'subscription',eventTitle:system||tags['msg-id']||'Evento'};}
 if(!body)return null;
 if(tags['msg-id']==='highlighted-message')return {...base,content:body,kind:'highlighted',eventTitle:'Mensagem destacada'};
 if(tags['custom-reward-id'])return {...base,content:body,kind:'reward',eventTitle:'Resgate de pontos'};
 const bits=Number(tags['bits']);if(bits>0)return {...base,content:body,kind:'superchat',eventTitle:'Bits',amount:`${bits} bits`};
 return {...base,content:body,kind:'chat'};
}
type YouTubeItem={id:string;snippet:{type?:string;publishedAt:string;displayMessage?:string;superChatDetails?:{amountDisplayString?:string;userComment?:string};superStickerDetails?:{amountDisplayString?:string;superStickerMetadata?:{altText?:string}};newSponsorDetails?:{memberLevelName?:string};memberMilestoneChatDetails?:{userComment?:string;memberMonth?:number}};authorDetails:{displayName:string}};
export function parseYouTubeItem(m:YouTubeItem):LiveMessage|null{
 const sn=m.snippet;const base={id:m.id,platform:'youtube' as const,author:m.authorDetails.displayName,time:sn.publishedAt};
 switch(sn.type){
  case 'superChatEvent':return {...base,kind:'superchat',eventTitle:'Super Chat',amount:sn.superChatDetails?.amountDisplayString??null,content:sn.superChatDetails?.userComment||sn.displayMessage||''};
  case 'superStickerEvent':return {...base,kind:'supersticker',eventTitle:'Super Sticker',amount:sn.superStickerDetails?.amountDisplayString??null,content:sn.superStickerDetails?.superStickerMetadata?.altText||sn.displayMessage||'Sticker'};
  case 'newSponsorEvent':return {...base,kind:'membership',eventTitle:'Novo membro',content:sn.displayMessage||sn.newSponsorDetails?.memberLevelName||'Tornou-se membro'};
  case 'memberMilestoneChatEvent':return {...base,kind:'membership',eventTitle:'Marco de membro',content:sn.memberMilestoneChatDetails?.userComment||sn.displayMessage||''};
  case 'membershipGiftingEvent':case 'giftMembershipReceivedEvent':return {...base,kind:'membership',eventTitle:'Presente de assinatura',content:sn.displayMessage||'Assinatura presenteada'};
  default:return sn.displayMessage?{...base,kind:'chat',content:sn.displayMessage}:null;
 }
}
export function eventLabel(m:LiveMessage){if(!m.kind||m.kind==='chat')return null;return [m.eventTitle,m.amount].filter(Boolean).join(' · ');}
export function toRow(m:LiveMessage){return {provider_message_id:m.id,author_name:m.author,content:m.content,received_at:m.time,kind:m.kind??'chat',event_title:m.eventTitle??null,amount:m.amount??null};}
export function fromRow(m:{provider_message_id:string;platform:string;author_name:string;content:string;received_at:string;kind?:string|null;event_title?:string|null;amount?:string|null}):LiveMessage{return {id:m.provider_message_id,platform:m.platform==='youtube'?'youtube':'twitch',author:m.author_name,content:m.content,time:m.received_at,kind:(m.kind as MessageKind)||'chat',eventTitle:m.event_title??null,amount:m.amount??null};}
export function isRelevant(message:LiveMessage,preferences:{highlight_links:boolean;highlight_caps:boolean}){return (preferences.highlight_links&&/https?:\/\//i.test(message.content))||(preferences.highlight_caps&&message.content.length>15&&message.content===message.content.toUpperCase()&&/[A-ZÀ-Ü]/.test(message.content));}
export type SendTarget='twitch'|'youtube'|'both';
export function sendLimit(target:SendTarget){return target==='twitch'?500:200;}
export function sendPlatforms(target:SendTarget):Array<'twitch'|'youtube'>{return target==='both'?['twitch','youtube']:[target];}
