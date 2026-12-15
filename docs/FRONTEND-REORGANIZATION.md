# BOB LOST STUDIO — Frontend Reorganization

Status: implementation in isolated branches; Android/Streamlabs acceptance and final product-shell redesign remain pending.

## Product goal

Bring Studio, MOD CENTER and CLIPS together under the single product name **BOB LOST STUDIO**. Preserve each module's current capabilities, data ownership, authentication boundary and operational service until a separately reviewed migration proves it is safe to change them.

The product is mobile-first. Desktop is an additional layout, not the design source.

## Verified repositories and runtime boundaries

- **Studio:** `ttvboblost/Overlay`; Express/Node 20+, WebSocket, PWA and the Streamlabs browser-source renderer. Its output URL remains the canonical visual output.
- **MOD CENTER:** `ttvboblost/boblostchats` (private); React 19, TanStack Start/Router, Vite, Supabase and authenticated server functions. It owns the unified Twitch/YouTube chat, moderation and actual live-broadcast player.
- **CLIPS:** `ttvboblost/Api-Twitch-`; TypeScript/Express/PostgreSQL, Twitch OAuth/Helix, encrypted credentials, clip history and bot-compatible endpoints.

These are separate repositories and services today. The current integration is server-to-server/API based; the source trees have not yet been consolidated into a monorepo.

## Current implementation checkpoint

### Studio frontend foundation

- The original Studio HTML, JavaScript and CSS have been separated into ordered files without changing the existing visual behavior in this foundation slice.
- `studio-core.js`, `studio-clips.js` and `studio-mod-center.js` are loaded before the main Studio application.
- PWA cache version and static asset revalidation policy were updated.
- The scene renderer, editor, output, camera, audio, transitions and existing scene state remain Studio-owned.

### MOD CENTER integration

- Studio Deck + Chat uses the MOD CENTER unified chat through an authenticated server-side bridge.
- Twitch and YouTube messages share the existing MOD CENTER `chat_messages` source of truth.
- Sending supports Twitch, YouTube or both; moderation actions are authorized server-side.
- The actual live-broadcast player remains on a distinct MOD CENTER view.
- Studio's local scene-composition preview remains independent and authoritative for unsent scene edits.
- Pairing uses a signed, revocable per-user credential stored encrypted server-side. The browser does not receive the bearer credential.
- Android browser popup loss is handled by a one-time manual-copy fallback.

### CLIPS integration

- Studio uses the existing CLIPS API contracts for clip creation, history and lookup.
- Existing Nightbot, StreamElements, Wizebot and legacy bot endpoints remain unchanged.
- CLIPS remains an independent backend/service; no token or user migration has occurred.

## Preview contract

Keep these views distinct:

1. **Scene preview:** Studio's local composition, including selected scene, layers, camera, overlays and aspect ratio.
2. **Live preview:** the actual Twitch/YouTube broadcast player provided by MOD CENTER.

A broadcast player cannot replace the scene editor preview because it does not display unsent Studio edits.

## Target product navigation

- **Studio:** scenes, scene editor, scene preview, camera, overlays, transitions, audio mixer, control deck and Streamlabs output.
- **CLIPS:** clip creation, history, lookup and only those processing/editing actions supported by the existing backend.
- **MOD CENTER:** unified Twitch/YouTube chat, moderation, channels and platform connections.
- **Settings:** account, access, module connections and preferences.

The eventual product shell should provide one consistent navigation and identity while preserving module-level permissions and server boundaries.

## Security and migration constraints

- Do not infer account linkage from matching email addresses.
- Do not expose OAuth access/refresh tokens, service-role keys, API secrets or integration bearer credentials to browser code.
- Keep tenant/channel ownership checks and existing RLS policies.
- Do not merge authentication systems or databases as part of frontend restructuring.
- Do not delete legacy connection data while a replacement integration is being validated.
- Keep work on isolated branches and use tests/builds before review.
- No production merge or deployment without explicit user approval.

## Remaining gates

1. Finish the intended visual redesign of the Studio frontend and validate it on Android.
2. Test MOD CENTER pairing, Google-login return, channel ownership and revocation on Android Chrome.
3. Test live Twitch/YouTube ingestion, send, moderation and live player with real authorized channels.
4. Test scene composition, output URL, camera, audio, transitions and PWA behavior in Streamlabs Mobile.
5. Verify all source trees and prepare a history-preserving monorepo migration while retaining separate deployment boundaries.
6. Run full regression tests and review the resulting pull requests.
7. Obtain explicit approval before merge/deployment.

No production deploy, database migration, account migration or real credential rotation is included in this branch checkpoint.
