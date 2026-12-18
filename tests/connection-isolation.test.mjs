import test from "node:test";
import assert from "node:assert/strict";
import {readFile} from "node:fs/promises";
import vm from "node:vm";
const server=await readFile(new URL("../server.js",import.meta.url),"utf8");
const snippet=(from,to)=>server.slice(server.indexOf(from),server.indexOf(to,server.indexOf(from)));

test("Only a confirmed owner without a personal Clips record can use the legacy credential",async()=>{
  const owner={role:"owner",email:"a@example.test",sid:"a"};
  const member={role:"user",email:"b@example.test",sid:"b"};
  let access={valid:true,...owner};
  const connections={a:[],b:[]};
  const credential=vm.runInNewContext(snippet("const CLIP_API_BASE=","function safeClipEndpoint")+";getClipApiCredential",{
    URL,process:{env:{BOB_LOST_CLIPS_API_KEY:"legacy"}},
    decryptConnectionSecret:value=>value.slice(4),
    callSyncFunction:async({action},sid)=>action==="list-connections"?{connections:connections[sid]}:access
  });
  assert.equal((await credential(member)).key,"");
  assert.equal((await credential(owner)).key,"legacy");
  for(const altered of [{role:"user"},{valid:false},{email:member.email}]){
    access={valid:true,...owner,...altered};
    assert.equal((await credential(owner)).key,"");
  }
  access={valid:true,...owner};
  connections.a=[{kind:"clips"}];
  assert.equal((await credential(owner)).key,"");
  connections.b=[{kind:"clips",secret_ciphertext:"enc:personal"}];
  assert.equal((await credential(member)).key,"personal");
});

test("Twitch and YouTube renew once on 401 and never retry a 403",async()=>{
  for(const platform of ["twitch","youtube"]){
    for(const statuses of [[401,200],[401,401],[403]]){
      let calls=0,refreshes=0;
      const tokens={access_token:"old",async _refreshAfterUnauthorized(){refreshes++;this.access_token="renewed";}};
      const request=vm.runInNewContext(snippet("async function nativeFetch(","const nativeYouTubeSearchCache")+";nativeFetch",{
        AbortSignal,platformOAuthCredentials:()=>({clientId:"test"}),
        fetch:async(_,options)=>{
          assert.equal(options.headers.Authorization,calls?"Bearer renewed":"Bearer old");
          const status=statuses[calls++];
          return {status,ok:status===200,json:async()=>({})};
        }
      });
      if(statuses.at(-1)===200)await request(platform,tokens,"test");
      else await assert.rejects(request(platform,tokens,"test"));
      assert.equal(calls,statuses.length);
      assert.equal(refreshes,statuses.length-1);
    }
  }
});
