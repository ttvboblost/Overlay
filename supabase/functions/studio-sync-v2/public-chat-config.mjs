// Only public identifiers are returned. OAuth notes are parsed in memory,
// never returned; staging connections cannot change the production room.
const TWITCH=/^[a-z0-9_]{1,30}$/i, HANDLE=/^[A-Za-z0-9._-]{1,100}$/, CHANNEL=/^UC[A-Za-z0-9_-]{22}$/, VIDEO=/^[A-Za-z0-9_-]{11}$/;
function metadata(row){try{const m=JSON.parse(row?.notes||"{}");return m&&typeof m==="object"?m:{};}catch{return {};}}
function urlFor(value,hosts){try{const u=new URL(String(value||""));return u.protocol==="https:"&&hosts.includes(u.hostname.toLowerCase())&&!u.username&&!u.password?u:null;}catch{return null;}}
function twitchLogin(row){
 const m=metadata(row),raw=String(row?.public_value||"").trim(),login=String(m.accountLogin||"");
 if(String(m.accountId||"")===raw&&raw&&TWITCH.test(login)&&!/^\d+$/.test(login))return login.toLowerCase();
 const endpoint=urlFor(row?.endpoint,["twitch.tv","www.twitch.tv","m.twitch.tv"]);
 const part=endpoint?.pathname.split("/").filter(Boolean)[0]||"";
 if(TWITCH.test(part)&&!/^\d+$/.test(part))return part.toLowerCase();
 const direct=raw.replace(/^@/,"");
 return TWITCH.test(direct)&&!/^\d+$/.test(direct)?direct.toLowerCase():"";
}
function youtubeTarget(row){
 const out={youtubeHandle:"",youtubeChannelId:"",youtubeVideoId:""};
 const raw=String(row?.public_value||"").trim(),m=metadata(row);
 // Canonical channel IDs are not handles and must not become fixed video IDs.
 if(CHANNEL.test(raw)){if(!m.accountId||m.accountId===raw)out.youtubeChannelId=raw;return out;}
 const endpoint=urlFor(row?.endpoint,["youtube.com","www.youtube.com","m.youtube.com","youtu.be"]);
 const parts=endpoint?.pathname.split("/").filter(Boolean)||[];
 if(endpoint){
  const v=endpoint.hostname==="youtu.be"?parts[0]:endpoint.searchParams.get("v")||(parts[0]==="live"?parts[1]:"");
  if(VIDEO.test(v||"")){out.youtubeVideoId=v;return out;}
  if(parts[0]==="channel"&&CHANNEL.test(parts[1]||"")){out.youtubeChannelId=parts[1];return out;}
  const handle=parts[0]?.startsWith("@")?parts[0].slice(1):"";
  if(HANDLE.test(handle)){out.youtubeHandle=handle;return out;}
 }
 if(raw.startsWith("@")&&HANDLE.test(raw.slice(1)))out.youtubeHandle=raw.slice(1);
 else if(VIDEO.test(raw))out.youtubeVideoId=raw; // legacy bare video identifier
 else if(HANDLE.test(raw))out.youtubeHandle=raw;
 return out;
}
export function publicChatConfig(rows){
 const production=(rows||[]).filter(row=>!String(row.label||"").endsWith(" [STAGING]"));
 // Query orders newest first; choose a configured identifier from that
 // account only, not an arbitrary fallback or another account.
 const twitch=production.find(row=>row.kind==="twitch"),youtube=production.find(row=>row.kind==="youtube");
 return {twitchChannel:twitchLogin(twitch),...youtubeTarget(youtube)};
}
