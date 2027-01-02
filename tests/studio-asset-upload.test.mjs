import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import vm from "node:vm";
const source = readFileSync(new URL("../public/studio-asset-upload.js", import.meta.url),"utf8");
const editor = readFileSync(new URL("../public/scene-editor.js", import.meta.url),"utf8");
const studio = readFileSync(new URL("../public/studio-app.js", import.meta.url),"utf8");
const max = 50*1024*1024;
function gif(size, signature="GIF89a"){
  const header=Uint8Array.from([...signature].map(c=>c.charCodeAt(0)).concat([0,5,208,2]));
  return {name:"original.gif",type:"image/gif",size,slice:()=>({arrayBuffer:async()=>header.buffer})};
}
function fixture(fetch){
  const window={}; vm.runInNewContext(source,{window,fetch,URL});return window.BobStudioAssetUpload;
}
test("GIFs de 500 KiB até 50 MiB preservam proporções e bytes, sem base64",async()=>{
  const calls=[];
  const api=fixture(async(url,options)=>{
    calls.push({url,options});
    return calls.length===1?{ok:true,json:async()=>({projectUrl:"https://example.supabase.co",bucket:"studio-assets",path:"room-hash/test.gif",token:"opaque"})}:{ok:true};
  });
  const file=gif(max);
  assert.equal((await api.validate(gif(500*1024+1))).ratio,1280/720);
  const result=await api.upload(file,"room-id");
  assert.equal(result.src,"https://example.supabase.co/storage/v1/object/public/studio-assets/room-hash/test.gif");
  assert.equal(result.ratio,1280/720);
  assert.equal(calls[0].url,"/api/studio-sync");
  assert.equal(JSON.parse(calls[0].options.body).roomKey,"room-id");
  assert.equal(calls[1].options.body,file);
  assert.equal(calls[1].options.headers["Content-Type"],"image/gif");
  assert.equal(calls[1].options.headers["x-upsert"],"false");
  assert.match(api.RECOMMENDATION,/celulares mais fracos/);
});
test("validação rejeita zero, acima do limite, MIME incorreto e GIF falso antes de rede",async()=>{
  const api=fixture(()=>{throw Error("rede não esperada");});
  for(const bad of [gif(0),gif(max+1),gif(100,"FAKE89"),{...gif(100),type:"image/svg+xml"}]){
    await assert.rejects(api.upload(bad,"room-id"));
  }
});
test("falha na assinatura, falha no PUT e cancelamento não produzem URL",async()=>{
  const file=gif(100);
  await assert.rejects(fixture(async()=>({ok:false,status:429,json:async()=>({error:"asset_limit_reached"})})).upload(file,"room"),/100 arquivos/);
  let n=0;
  await assert.rejects(fixture(async()=>++n===1?{ok:true,json:async()=>({projectUrl:"https://example.supabase.co",bucket:"studio-assets",path:"room-hash/test.gif",token:"opaque"})}:{ok:false,status:413}).upload(file,"room"),/HTTP 413/);
  await assert.rejects(fixture(()=>{throw Error("rede não esperada");}).upload(file,"room",()=>{},{aborted:true}),/cancelado/);
});
test("editor e biblioteca compartilham upload, e editor continua usando orientação e persistência da cena",()=>{
  assert.match(editor,/BobStudioAssetUpload\.upload\(file,room,communicate\)/);
  assert.match(studio,/BobStudioAssetUpload\.upload\(file,key/);
  assert.doesNotMatch(editor,/500\*1024/);
  assert.match(editor,/height=Math\.max\(5,Math\.min\(55,35\*w\/\(h\*\(ratio\|\|w\/h\)\)\)\)/);
  assert.match(editor,/if\(list.length&&addLayers\(list,expected\)\)/);
  assert.match(editor,/sync\.change\(sceneId,next\.scene,next\.layers/);
  assert.match(editor,/input\.addEventListener\("cancel"/);
});
