// WebView requests both audio permissions together. The file chooser uses URI grants.
const required=['INTERNET','ACCESS_NETWORK_STATE','CAMERA','RECORD_AUDIO','MODIFY_AUDIO_SETTINGS'];
export function normalizePermissions(xml){
  if(!/<application\b/.test(xml))throw Error("Manifesto Android sem application");
  xml=xml.replace(/^[ \t]*<uses-permission\b(?=[^>]*android:name="android\.permission\.READ_(?:MEDIA_(?:IMAGES|VIDEO|AUDIO|VISUAL_USER_SELECTED)|EXTERNAL_STORAGE)")[^>]*\/>[ \t]*\r?\n?/gm,'');
  for(const name of required){
    const attr='android:name="android.permission.'+name+'"';
    if(!xml.includes(attr))xml=xml.replace('<application','<uses-permission '+attr+' />\n    <application');
  }
  return xml;
}
