"use strict";

/** Only images returned by the providers' documented live APIs, never a URL from the caller. */
function platformPreviewImage(platform, metadata) {
  if (!metadata || !["twitch", "youtube"].includes(platform)) return null;
  let candidates, hostname;
  if (platform === "twitch") {
    hostname = /^static-cdn\.jtvnw\.net$/;
    candidates = [typeof metadata.thumbnail_url === "string"
      ? metadata.thumbnail_url.replaceAll("{width}", "640").replaceAll("{height}", "360") : null];
  } else {
    if (!["public", "unlisted"].includes(metadata.privacy)) return null;
    hostname = /^(?:i\.ytimg\.com|img\.youtube\.com)$/;
    candidates = ["standard","high","medium","default","maxres"].map(size => metadata.thumbnails?.[size]?.url);
  }
  for (const raw of candidates) {
    if (typeof raw !== "string" || raw.length > 2048) continue;
    try {
      const u = new URL(raw);
      if (u.protocol !== "https:" || u.username || u.password || u.port ||
          !hostname.test(u.hostname) || u.hash) continue;
      // Do not proxy these URLs or send the provider OAuth token to the browser.
      return u.href;
    } catch {}
  }
  return null;
}

module.exports = {platformPreviewImage};
