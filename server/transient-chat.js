"use strict";

// Chat is intentionally volatile: no database or disk writes. Every lookup
// requires the provider's current broadcast identity. Offline or a different
// broadcast discards the previous buffer, even without an observed offline gap.
function createTransientChat({now=Date.now,maxChannels=128,maxMessages=500,maxTotal=5000,ttl=15*60_000}={}) {
  const entries=new Map();
  function sweep(){
    const time=now();
    for(const [key,entry] of entries)if(time-entry.touched>=ttl)entries.delete(key);
    while(entries.size>maxChannels)entries.delete(entries.keys().next().value);
    let count=[...entries.values()].reduce((n,entry)=>n+entry.messages.size,0);
    while(count>maxTotal&&entries.size>1){const key=entries.keys().next().value;count-=entries.get(key).messages.size;entries.delete(key);}
  }
  function current(owner,channel,live){
    sweep();
    const key=JSON.stringify([owner,channel]);
    const id=String(live?.id||"");
    if(!id){entries.delete(key);return null;}
    let entry=entries.get(key);
    if(!entry||entry.id!==id)entry={id,start:Date.parse(live.startedAt||""),messages:new Map(),touched:now()};
    entry.touched=now();
    entries.delete(key);entries.set(key,entry);sweep();
    return entry;
  }
  const sorted=entry=>entry?[...entry.messages.values()].sort((a,b)=>String(a.received_at).localeCompare(String(b.received_at))):[];
  function read(owner,channel,live){return sorted(current(owner,channel,live));}
  function append(owner,channel,live,messages){
    const entry=current(owner,channel,live);
    if(!entry)return [];
    for(const item of messages){
      const time=Date.parse(item?.received_at||"");
      if(!item?.provider_message_id||!Number.isFinite(time)||(Number.isFinite(entry.start)&&time<entry.start))continue;
      entry.messages.set(String(item.provider_message_id),item);
    }
    const keep=sorted(entry).slice(-maxMessages);
    entry.messages=new Map(keep.map(item=>[String(item.provider_message_id),item]));
    sweep();return keep;
  }
  function remove(owner,channel,id){
    const entry=entries.get(JSON.stringify([owner,channel]));
    entry?.messages.delete(String(id));
  }
  // Timer only drops volatile memory. It never keeps the server running.
  const timer=setInterval(sweep,Math.min(ttl,60_000));timer.unref?.();
  return {read,append,remove,sweep,close:()=>clearInterval(timer)};
}
module.exports={createTransientChat};
