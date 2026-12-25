import test from "node:test";
import assert from "node:assert/strict";
import {publicChatConfig} from "../supabase/functions/studio-sync-v2/public-chat-config.mjs";
const a="UC"+"a".repeat(22),b="UC"+"b".repeat(22);
const twitch=(label,id,login)=>({kind:"twitch",label,public_value:id,notes:JSON.stringify({accountId:id,accountLogin:login,privateExample:"not returned"})});
const yt=(label,id)=>({kind:"youtube",label,public_value:id,notes:JSON.stringify({accountId:id,accountName:"not a handle"})});
test("room config uses canonical OAuth identifiers, ignores staging, never exposes account metadata",()=>{
 const config=publicChatConfig([twitch("Twitch [STAGING]","123","wrong"),yt("YouTube [STAGING]",b),twitch("Twitch","123","owner_a"),yt("YouTube",a)]);
 assert.deepEqual(config,{twitchChannel:"owner_a",youtubeHandle:"",youtubeChannelId:a,youtubeVideoId:""});
 assert.deepEqual(publicChatConfig([]),{twitchChannel:"",youtubeHandle:"",youtubeChannelId:"",youtubeVideoId:""});
 assert.equal(publicChatConfig([twitch("Twitch","456","owner_b"),yt("YouTube",b)]).youtubeChannelId,b);
 assert.equal(JSON.stringify(config).includes("privateExample"),false);
});
test("legacy explicit handles, video URLs and channel URLs are supported without mixing channels",()=>{
 assert.equal(publicChatConfig([{kind:"twitch",endpoint:"https://www.twitch.tv/real_user"}]).twitchChannel,"real_user");
 assert.equal(publicChatConfig([{kind:"youtube",public_value:"@abcdefghijk"}]).youtubeHandle,"abcdefghijk");
 assert.equal(publicChatConfig([{kind:"youtube",endpoint:"https://youtu.be/abcdefghijk"}]).youtubeVideoId,"abcdefghijk");
 assert.equal(publicChatConfig([{kind:"youtube",endpoint:"https://www.youtube.com/channel/"+a}]).youtubeChannelId,a);
 assert.equal(publicChatConfig([{kind:"youtube",endpoint:"https://evil.invalid/watch?v=abcdefghijk"}]).youtubeVideoId,"");
 assert.equal(publicChatConfig([{kind:"twitch",public_value:"123456"}]).twitchChannel,"");
 assert.equal(publicChatConfig([{kind:"youtube",public_value:a,notes:JSON.stringify({accountId:b})}]).youtubeChannelId,"");
});
