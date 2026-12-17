import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "npm:@supabase/supabase-js@2";

// Only Render holds the signing key. The payload stays encrypted across this boundary.
const verifier = await crypto.subtle.importKey("spki",
  Uint8Array.from(atob("MCowBQYDK2VwAyEA91QqCsBKQS3H7cfsgaTGOyaUkUi3EyxPpDbsYHueNfw="), c=>c.charCodeAt(0)),
  "Ed25519", false, ["verify"]);
const db=createClient(Deno.env.get("SUPABASE_URL")!,Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,
  {auth:{persistSession:false,autoRefreshToken:false}});
Deno.serve(async req=>{
  const reject=(status:number)=>new Response(null,{status});
  if(req.method!=="POST" || Number(req.headers.get("content-length")||0)>24000)return reject(400);
  try {
    const signature=req.headers.get("x-studio-signature")||"";
    if(!/^[A-Za-z0-9+/]{86}==$/.test(signature))return reject(403);
    const body=await req.text();
    if(body.length>24000||!await crypto.subtle.verify("Ed25519",verifier,
      Uint8Array.from(atob(signature),c=>c.charCodeAt(0)),new TextEncoder().encode(body)))return reject(403);
    const {op,ref,ticket,proof,box,time}=JSON.parse(body);
    if(!Number.isSafeInteger(time)||Math.abs(Date.now()-time)>30000||
      !["start","open","finish","exchange"].includes(op))return reject(400);
    const {data,error}=await db.rpc("studio_native_step",{op,ref,ticket,proof,box});
    if(error)return reject(503);
    return Response.json({result:data},{headers:{"Cache-Control":"no-store"}});
  }catch{return reject(503);}
});
