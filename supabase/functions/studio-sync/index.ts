import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "npm:@supabase/supabase-js@2";
import { toPublicState } from "./public-state.mjs";
const headers={"Access-Control-Allow-Origin":"*","Access-Control-Allow-Headers":"authorization, x-client-info, apikey, content-type","Access-Control-Allow-Methods":"POST, OPTIONS","Content-Type":"application/json","Cache-Control":"no-store"};
const json=(body:unknown,status=200)=>new Response(JSON.stringify(body),{status,headers});
Deno.serve(async(req:Request)=>{
 if(req.method==="OPTIONS")return new Response("ok",{headers});
 if(req.method!=="POST")return json({error:"method_not_allowed"},405);
 try{
 const body=await req.json();
 if(body?.action!=="load")return json({error:"legacy_endpoint_read_only"},403);
 const key=body.roomKey;
 if(typeof key!=="string"||!/^[a-zA-Z0-9_-]{4,128}$/.test(key))return json({error:"invalid_room_key"},400);
 const hash=Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",new TextEncoder().encode(key))),b=>b.toString(16).padStart(2,"0")).join("");
 const db=createClient(Deno.env.get("SUPABASE_URL")!,Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,{auth:{persistSession:false,autoRefreshToken:false}});
 const {data,error}=await db.from("studio_rooms").select("state").eq("room_key_hash",hash).maybeSingle();
 if(error)throw error;
 if(!data)return json({error:"room_not_found"},404);
 return json({state:toPublicState(data.state)});
 }catch{return json({error:"internal_error"},500);}
});
