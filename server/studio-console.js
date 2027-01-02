"use strict";

// Call only on the authenticated /studio/:key route. Never modify the shared
// index.html on disk: it is also served to Streamlabs and the audio output.
function renderStudioDocument(html,{activeLive=false,consoleEnabled=false,recordingFacecam=false}={}) {
  const liveMarkup=activeLive?'<meta name="bls-studio-native-live" content="1">'+
    (recordingFacecam?'<meta name="bls-studio-recording-facecam" content="1">':""):"";
  if(!consoleEnabled)return liveMarkup?html.replace("</head>",liveMarkup+"</head>"):html;
  const styles=["studio-carbon.css","studio-console.css","studio-console-deck.css"]
    .map(name=>'<link rel="stylesheet" href="/'+name+(name==='studio-console-deck.css'?'?v=8':name==='studio-console.css'?'?v=5':'?v=4')+'">').join("");
  return html.replace(/<html(?=\s|>)/i,'<html data-studio-skin="carbon"')
    .replace('/studio-app.js?v=54','/studio-app.js?v=58')
    .replace('/studio-experience.js?v=8','/studio-experience.js?v=9')
    .replace("</head>",liveMarkup+styles+'<link rel="stylesheet" href="/bl-ui/theme.css?v=20"><link rel="stylesheet" href="/bl-ui/layout.css?v=20"><link rel="stylesheet" href="/bl-ui/integration.css?v=20"><link rel="stylesheet" href="/studio-dashboard.css?v=1"><link rel="stylesheet" href="/studio-account-profile.css?v=1"><script src="/studio-account-profile.js?v=1"></script><script src="/bl-ui/icons.js"></script><script src="/bl-ui/shell.js?v=23" data-screen="studio"></script>'+"</head>");
}
module.exports={renderStudioDocument};
