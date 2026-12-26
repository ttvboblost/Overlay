// Data export is deliberately narrower than the live/public scene projection.
// Never forward arbitrary text, IDs, URLs, provider data, secrets or raw rows.
const kinds = ["twitch", "youtube", "obs", "streamlabs"];
const layerTypes = ["image", "iframe", "text", "camera", "countdown", "screen"];
const ticketStatuses = ["received", "in_review", "resolved", "closed"];
const PAGE = 100;
const CAP = 500;
const object = x => x && typeof x === "object" && !Array.isArray(x) ? x : {};
const choice = (x, values, fallback = null) => values.includes(x) ? x : fallback;
const number = (x, min, max) => typeof x === "number" && Number.isFinite(x) ? Math.min(max, Math.max(min, x)) : null;
const timestamp = x => typeof x === "string" && /^\d{4}-\d{2}-\d{2}T/.test(x) && Number.isFinite(Date.parse(x)) ? new Date(x).toISOString() : null;
const bounded = (x, max) => Array.isArray(x) ? x.slice(0, max) : [];
const color = x => typeof x === "string" && /^#[0-9a-f]{6}$/i.test(x) ? x : null;

function layer(input, scene, index) {
  const x = object(input);
  const type = choice(x.type, layerTypes);
  if (!type || scene === undefined) return null;
  return { layer: index + 1, scene, type, x: number(x.x,0,100), y: number(x.y,0,100),
    width: number(x.width,1,100), height: number(x.height,1,200), color: color(x.color),
    fontSize: number(x.fontSize,8,240), mirror: type==="camera" && x.mirror===true,
    visible: x.visible!==false, locked: x.locked===true,
    ...(type==="countdown" ? { durationMinutes:number(x.durationMinutes,1,1440),
      timerStatus:choice(x.timerStatus,["idle","running","paused","finished"]),
      remainingSeconds:number(x.remainingSeconds,0,86400) } : {}) };
}
export function projectManifest(row) {
  if (!row) return null;
  const state = object(row.state);
  const scenes = bounded(state.scenes,20);
  const refs = new Map();
  for (const [index, raw] of scenes.entries()) {
    const id = object(raw).id;
    if (typeof id === "string" && !refs.has(id)) refs.set(id,index+1);
  }
  const mapped = scenes.map((raw,i)=>{
    const s=object(raw);
    return { scene:i+1, orientation:choice(s.orientation,["portrait","landscape"],"landscape"),
      defaultLayers:bounded(s.defaultLayers,80).map((l,j)=>layer(l,i+1,j)).filter(Boolean) };
  });
  const settings=object(state.settings), stinger=object(settings.stinger), countdown=object(settings.countdown), camera=object(settings.globalCamera);
  return {
    createdAt:timestamp(row.created_at), updatedAt:timestamp(row.updated_at),
    currentScene:refs.get(state.currentScene)??null,
    scenes:mapped, deck:bounded(state.deck,20).map(id=>refs.get(id)).filter(x=>x!==undefined),
    layers:bounded(state.layers,80).map((l,i)=>layer(l,refs.get(object(l).sceneId),i)).filter(Boolean),
    settings:{stinger:{type:choice(stinger.type,["slide","wipe","flash"]),
      entryMs:number(stinger.entryMs,250,3000), holdMs:number(stinger.holdMs,1000,10000),
      exitMs:number(stinger.exitMs,250,3000), cut:number(stinger.cut,10,90), volume:number(stinger.volume,0,1)},
      countdown:{status:choice(countdown.status,["idle","running","paused","finished"]),remainingSeconds:number(countdown.remainingSeconds,0,86400)},
      globalCamera:typeof camera.enabled==="boolean"?{enabled:camera.enabled,x:number(camera.x,0,100),y:number(camera.y,0,100),
        width:number(camera.width,5,100),height:number(camera.height,5,100),mirror:camera.mirror!==false}:null}
  };
}
async function paged(query, project) {
  const records=[];
  for(let offset=0; offset<=CAP; offset+=PAGE){
    const {data,error}=await query().range(offset,Math.min(offset+PAGE-1,CAP));
    if(error) throw error;
    if(!Array.isArray(data)) throw new Error("invalid export page");
    if(offset===CAP) return {records,limited:data.length>0};
    records.push(...data.map(project));
    if(data.length<PAGE) return {records,limited:false};
  }
  throw new Error("invalid export pagination");
}

export async function buildPrivacyExport(db, email) {
  if(typeof email!=="string" || !email) throw new Error("session required");
  const account=await db.from("studio_users").select("email,role,is_active,created_at,updated_at").eq("email",email).maybeSingle();
  if(account.error) throw account.error;
  if(account.data?.email!==email || account.data?.is_active!==true) throw new Error("account invalid");
  const room=await db.from("studio_rooms").select("state,created_at,updated_at").eq("owner_email",email).maybeSingle();
  if(room.error) throw room.error;
  const connections=await paged(
    ()=>db.from("studio_connections").select("kind,created_at,updated_at").eq("owner_email",email).in("kind",kinds)
      .not("label","like","% [STAGING]").order("id",{ascending:true}),
    row=>({kind:choice(row.kind,kinds),createdAt:timestamp(row.created_at),updatedAt:timestamp(row.updated_at)}));
  const support=await paged(
    ()=>db.from("studio_support_tickets").select("status,created_at,updated_at").eq("user_email",email).order("id",{ascending:true}),
    row=>({status:choice(row.status,ticketStatuses),createdAt:timestamp(row.created_at),updatedAt:timestamp(row.updated_at)}));
  return {version:1,scope:"studio_partial_metadata",generatedAt:new Date().toISOString(),
    account:{email,role:choice(account.data.role,["owner","user"]),active:true,
      createdAt:timestamp(account.data.created_at),updatedAt:timestamp(account.data.updated_at)},
    project:projectManifest(room.data),connections,support,
    omissions:["credentials_and_session_identifiers","private_urls_and_device_ids","freeform_text_and_saved_ids",
      "media_and_storage_objects","chat_events_and_other_connections","clips_and_external_services","logs_backups_and_local_device_data",
      "support_text_and_attachments","additional_records_if_limited"]};
}
