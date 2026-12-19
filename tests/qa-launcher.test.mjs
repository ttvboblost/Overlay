import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import vm from "node:vm";
const html=readFileSync(new URL("../scripts/qa/sandbox/launcher.html",import.meta.url),"utf8");
const script=html.match(/<script>([\s\S]*?)<\/script>/)[1];
const origin="https://bob-lost-studio-staging.onrender.com";
for(const [status,body,expected] of [[200,"ok",false],[200,"<html>login</html>",false],[503,"studio-qa-isolated-v1",false],[200,"studio-qa-isolated-v1",true]]){
 test("QA launcher refuses unverified hosts and responses "+status+" "+body,async()=>{
  let target,request;
  const button={},label={};
  await vm.runInNewContext(script,{
   document:{getElementById:id=>id==="retry"?button:label},window:{addEventListener(){}},
   fetch:async(url,options)=>{request={url,options};return {status,text:async()=>body};},
   location:{replace:url=>target=url},setTimeout,clearTimeout,AbortController
  });
  assert.equal(request.url,origin+"/qa/android/ready");
  assert.equal(request.options.redirect,"error");
  assert.equal(request.options.credentials,"omit");
  assert.equal(target,expected?origin+"/?bls_native=1":undefined);
  assert.equal(button.disabled,expected);
 });
}
