import test from "node:test";
import assert from "node:assert/strict";
import {platformPreviewImage} from "../server/platform-preview-image.js";
test("normalizes the Twitch Helix thumbnail template for a Deck card",()=>{
 const url="https://static-cdn.jtvnw.net/previews-ttv/live_user_fixture-{width}x{height}.jpg";
 assert.equal(platformPreviewImage("twitch",{thumbnail_url:url}),url.replace("{width}x{height}","640x360"));
 assert.equal(platformPreviewImage("twitch",{thumbnail_url:"https://static-cdn.jtvnw.net.invalid/frame.jpg"}),null);
 assert.equal(platformPreviewImage("twitch",{thumbnail_url:"https://u@static-cdn.jtvnw.net/frame.jpg"}),null);
});
test("keeps private and unknown-privacy YouTube images out of the Deck response",()=>{
 const thumbnails={high:{url:"https://i.ytimg.com/vi/example/hqdefault.jpg"}};
 assert.equal(platformPreviewImage("youtube",{privacy:"public",thumbnails}),thumbnails.high.url);
 for(const privacy of ["private",undefined,""]) assert.equal(platformPreviewImage("youtube",{privacy,thumbnails}),null);
 assert.equal(platformPreviewImage("youtube",{privacy:"public",thumbnails:{high:{url:"http://i.ytimg.com/vi/example.jpg"}}}),null);
});
