import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';

const implementation=readFileSync(new URL('../public/studio-app.js',import.meta.url),'utf8');
const facingHelper=implementation.slice(implementation.indexOf('  function localCameraFacing('),implementation.indexOf('  function sceneCameraPlacement('));
const preferenceHelper=implementation.slice(implementation.indexOf('  function sceneCameraPreference('),implementation.indexOf('  const visibleSceneCamera='));
const fn=preferenceHelper+facingHelper+implementation.slice(implementation.indexOf('  async function requestCamera(saved'),implementation.indexOf('  document.getElementById("nativeCameraDevice")?.addEventListener("change"'));
const coreSource=readFileSync(new URL("../public/studio-core.js",import.meta.url),"utf8");
function setup({liveDevice,chosen,savedDevice,pickerUsed=true,error}){
  const status={};const seen=[];
  const makeTrack=id=>({readyState:'live',label:id,getSettings:()=>({deviceId:id}),stop(){}});
  const makeStream=id=>{const track=makeTrack(id);return {getVideoTracks:()=>[track],getTracks:()=>[track]};};
  const layer={id:'a',type:'camera',sceneId:'s',cameraDeviceId:savedDevice};
  const browser={nativeCameraDeviceList:[],cameraOpening:false,cameraBlockedByNative:false,cameraPickerUsed:pickerUsed,
    nativeCameraStream:liveDevice?makeStream(liveDevice):null,
    state:{currentScene:'s',layers:[layer]},createCameraPeer:()=>({getSenders:()=>[],addTrack(){}}),
    renderStudio(){},send(){},document:{getElementById:id=>id==='nativeCameraStatus'?status:{value:chosen}},
    navigator:{mediaDevices:{getUserMedia:async constraints=>{
      seen.push(constraints.video.deviceId?.exact??'default');
      if(error)throw Object.assign(Error(),{name:error});
      return makeStream(seen.at(-1));}}}};
  browser.window ??= {};
  runInNewContext(coreSource,{window:browser.window});
  const request=runInNewContext(fn+'\nrequestCamera',browser);
  return {result:request(layer,false),seen,status,layer};
}
test('an explicit camera choice overrides the camera saved on another device',async()=>{
  const s=setup({chosen:'local',savedDevice:'other'});
  assert.equal(await s.result,true);assert.deepEqual(s.seen,['local']);assert.equal(s.layer.cameraDeviceId,'local');
});
test('explicit default does not retry the stale saved ID',async()=>{
  const s=setup({chosen:'',savedDevice:'other'});
  assert.equal(await s.result,true);assert.deepEqual(s.seen,['default']);
});
test('a matching running camera is reused instead of reopened',async()=>{
  const s=setup({chosen:'local',savedDevice:'local',liveDevice:'local'});
  assert.equal(await s.result,true);assert.deepEqual(s.seen,[]);
});
test('unavailable devices and capture contention give different feedback',async()=>{
  const missing=setup({chosen:'local',savedDevice:'old',error:'OverconstrainedError'});
  const busy=setup({chosen:'local',savedDevice:'old',error:'NotReadableError'});
  assert.equal(await missing.result,false);assert.match(missing.status.textContent,/Câmera padrão/);
  assert.equal(await busy.result,false);assert.match(busy.status.textContent,/em uso/);
});
