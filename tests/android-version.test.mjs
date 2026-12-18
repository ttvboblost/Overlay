import test from "node:test";
import assert from "node:assert/strict";
import {configureVersion} from "../scripts/android/release-version.mjs";
const file='applicationId "com.boblost.studio"\n  versionCode 1\n  versionName "1.0.0"\n';
const env={BLS_VERSION_CODE:"8",BLS_PREVIOUS_VERSION_CODE:"7",BLS_VERSION_NAME:"1.2.3-rc1"};
test("Android leaves default builds alone and supports a repeatable version override",()=>{
 assert.equal(configureVersion(file,{}),file);
 const next=configureVersion(file,env);
 assert.match(next,/versionCode 8\n  versionName "1.2.3-rc1"/);
 assert.equal(configureVersion(next,env),next);
 assert.equal(configureVersion(file.replaceAll("\n","\r\n"),env),next.replaceAll("\n","\r\n"));
});
test("Android rejects partial versions, downgrade, invalid input and unexpected Gradle layouts",()=>{
 for(const BLS_VERSION_CODE of ["7","6","0","2100000001","",undefined,"2; false"]){
  assert.throws(()=>configureVersion(file,{...env,BLS_VERSION_CODE}));
 }
 for(const BLS_VERSION_NAME of [undefined,"", '1.2.3"','1.2.3-\ninvalid'])assert.throws(()=>configureVersion(file,{...env,BLS_VERSION_NAME}));
 assert.throws(()=>configureVersion(file+file,env));
 assert.throws(()=>configureVersion(file.replace("studio","other"),env));
});
