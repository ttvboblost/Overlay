import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {normalizePermissions} from '../scripts/android/permissions.mjs';

const base = readFileSync(new URL('../android/app/src/main/AndroidManifest.xml',import.meta.url),'utf8');
const expected = ['INTERNET','ACCESS_NETWORK_STATE','CAMERA','RECORD_AUDIO','MODIFY_AUDIO_SETTINGS'];
test('Android declares both Capacitor audio permissions and keeps media hardware optional',()=>{
  for(const name of expected)assert.ok(base.includes('android.permission.'+name+'"'),name);
  for(const feature of ['camera','microphone'])assert.ok(base.includes('android.hardware.'+feature+'" android:required="false"'));
  assert.doesNotMatch(base,/android.permission.READ_(MEDIA_|EXTERNAL_STORAGE)/);
});
test('Regenerating Android removes legacy storage access without duplicating capture permissions',()=>{
  const legacy=base.replace(/.*MODIFY_AUDIO_SETTINGS.*\n/,'').replace('<application','<uses-permission android:name="android.permission.READ_EXTERNAL_STORAGE" android:maxSdkVersion="32" />\n    <uses-permission android:name="android.permission.READ_MEDIA_AUDIO" />\n    <application');
  const result=normalizePermissions(legacy);
  assert.doesNotMatch(result,/android.permission.READ_(MEDIA_|EXTERNAL_STORAGE)/);
  assert.equal(normalizePermissions(result),result);
  for(const name of expected)assert.equal(result.split('android.permission.'+name+'"').length,2);
  assert.match(result,/android:host="oauth"/);
});
