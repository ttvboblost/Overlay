# BOB LOST STUDIO — Frontend Module Map and Integration Contract

Date: 15 Dec 2026

This document records the current runtime boundaries before deeper JavaScript extraction or cross-product integration. It distinguishes verified source behavior from the proposed integration contract.

## 1. Studio runtime modes

`public/studio-app.js` is one classic-script IIFE with three runtime modes selected from the path:
- `studio`: authenticated control interface and local scene composition.
- `output`: transparent scene renderer used as the Streamlabs browser source.
- `audio`: dedicated audio receiver/output page.

The script intentionally remains a classic script. The shared core is loaded synchronously before it so initialization order is unchanged.

## 2. Extracted synchronous core

`public/studio-core.js` now contains helpers that do not depend on the Studio closure:
- safe localStorage read/write (including embedded-browser failure handling);
- HTML escaping;
- HTTPS and image-source validation;
- animated-GIF source detection;
- native countdown formatting;
- responsive output-canvas geometry calculation for landscape 16:9 and portrait 9:16.

The IIFE exposes a frozen `window.BobLostStudioCore` namespace. The app reads those helpers once at startup. Unit tests cover ordinary and blocked storage, URL/image validation, escaping, GIF detection and countdown formatting.

## 3. Remaining feature clusters and shared state

All remaining features still execute inside the same application closure. This is deliberate: they share mutable state, WebSocket lifecycle and DOM nodes.

| Cluster | Main state / functions | Shared dependencies |
|---|---|---|
| Runtime and output geometry | `mode`, `key`, `outputCanvas`, `fitOutputCanvas` | document, viewport, current scene |
| Room state and synchronization | `state`, `ws`, `pendingSave`, `send`, `connect`, `refreshOutputState` | room key, session cookie, WebSocket, state sanitizer |
| Audio input | `micStream`, `micAudioContext`, `startStudioMicrophone`, `stopStudioMicrophone`, `startMicPcmTransport` | mic gain, device permissions, WebSocket |
| Audio output | `audioRxContext`, `audioRxSources`, `receivePcmAudioFrame`, `renderAudioOutput` | audio socket, playback scheduling, output mode |
| Scene transitions | stinger buffers/URLs, `runStinger`, `switchSceneWithTransition` | shared settings, current scene, audio output |
| Native camera | `nativeCameraStream`, `cameraPeer`, signaling handlers, `addNativeCameraLayer` | shared layer state, WebRTC signaling, output camera streams |
| Scene composition | `renderStudioPreview`, `renderStudio`, `renderOutput` | scene/layer state, image cache, camera map, transitions |
| Editor and assets | `selectedLayerId`, editor snapshot, `renderEditorStage`, `assetApi`, `uploadAsset` | scene/layer state, upload endpoints, asset list |
| Deck and chat controls | `renderChatDeck`, `createLiveClip`, chat pane setup | current scene, scene deck, Studio session, CLIPS proxy |
| Countdown | `getSceneCountdowns`, `controlSceneCountdown`, `updateNativeCountdowns` | persisted scene/layer state and current time |
| Navigation/startup | `navigateDashboard`, editor open/cancel/reset functions, startup catch | DOM layout, mode, sync status |

### Safe next extraction order

1. Pure utilities (completed in `studio-core.js`).
2. Standalone feature factories with explicit inputs/outputs (CLIPS workspace completed in `studio-clips.js`).
3. Stateless formatting/validation and pure data transforms with unit tests.
4. Feature factories that receive explicit dependencies (state, DOM references, network functions, render callbacks).
5. Only then move audio, camera, editor and renderer into separate files.

Do not split functions that close over `state`, `ws`, microphone streams, camera peers or DOM nodes into independent modules without an explicit dependency contract.

## 4. Identity and storage boundaries

### Studio
- The browser receives a signed Studio session cookie; the server validates its HMAC, expiry and required claims.
- Protected requests validate the session ID (`sid`) against the Studio Sync service.
- The session carries a Google subject (`sub`), email, role and room key.
- Studio connection records are scoped by the authenticated Studio account email in the sync function.
- Connection secrets are encrypted by the Studio server with AES-256-GCM using a key derived from `SESSION_SECRET`. The browser sees masked status, not the stored ciphertext/plaintext credential.
- The CLIPS proxy uses the authenticated Studio session. A per-account API key is encrypted by the Studio server and stored in the existing connection secret field; the proxy decrypts it only server-side. The default endpoint may use the server environment credential when no per-account key exists. Legacy `key=` query parameters are hidden from the connection UI and migrated to the encrypted field when the connection is saved. The browser receives only a masked key status, never the credential.
- When the configured endpoint is the official Bob Lost Clips host and an API key is available, Studio creates clips through the native authenticated `POST /api/clips` route using a server-side Bearer header. Studio also exposes authenticated `GET /api/clips/history` and `GET /api/clips/:id` proxies used by the new Studio CLIPS workspace. Non-standard custom hosts retain the existing bot-compatible GET endpoint for clip creation; history/detail proxy is intentionally limited to the official CLIPS host.

### MOD CENTER
- Server functions require a Bearer JWT. The middleware validates claims; protected operations additionally call `authorizeUser`, which verifies the authenticated user, confirmed email, `is_authorized()` and (where needed) role.
- Channel operations check ownership against the authenticated Supabase `user_id`.
- Twitch and YouTube platform credentials are kept server-side; privileged Supabase admin client imports are server-only.
- `ChatPage` is not a standalone client widget: it depends on authenticated server functions, user workspace/channel selection, channel ownership and platform connection state.
- The current public external chat endpoint is read-only, protected by one global `EXTERNAL_CHAT_API_KEY`, and hardcodes the primary Twitch/YouTube channel IDs. It is not a multi-user chat API and does not support sending or moderation.

## 5. Implemented cross-product integration contract

A Studio/MOD CENTER link is explicit and account-scoped. Do not infer a link from matching email addresses.

Implemented flow on the isolated integration branches:
1. An authenticated MOD CENTER user initiates pairing from the Connections UI.
2. MOD CENTER issues a signed, per-user bearer credential with a 180-day lifetime; the credential is stored encrypted in the existing `app_user_connections` vault under the `bob-lost-studio` connector.
3. Studio receives the credential through an exact-origin popup handshake with a one-time nonce and acknowledgement. If Android browser behavior severs `window.opener`, the UI provides a one-time manual-copy fallback.
4. Studio stores the credential encrypted in its existing per-account connection store. The bearer credential is not written to browser localStorage or exposed to browser API calls.
5. Studio server routes call MOD CENTER's authenticated `/api/studio/*` endpoints. MOD CENTER validates the credential, resolves the linked Supabase `user_id`, checks channel/message ownership and applies per-user rate limits.
6. Disconnect/revoke invalidates the remote credential and clears the Studio-side encrypted secret.

This implementation reuses the existing encrypted connection vault and does not add a database table or migration. The bridge has passed isolated branch CI, but real-account pairing, Android popup behavior, live platform permissions and revocation still require physical acceptance tests. Do not substitute the global read-only external chat key, email matching, a service-role key or a browser-held platform token.

## 6. Preview contract

Keep two distinct views:
- **Cena / prévia do Studio**: the local composition being edited or sent to the Studio output.
- **Transmissão ao vivo**: the actual Twitch/YouTube broadcast player implemented in MOD CENTER's moderation workspace.

The broadcast player must not replace the scene-composition preview. It can be reused as a live-watch panel once the authenticated account/channel bridge is in place.

## 7. CLIPS workspace checkpoint

The Studio dashboard now has a dedicated **CLIPS** page. It:
- creates a clip through the authenticated Studio proxy;
- loads the authenticated account's clip history;
- opens the Twitch clip and, when present, its edit URL;
- checks clip availability through the per-clip proxy.

History/detail are available only when the configured service is the official Bob Lost Clips host and an API key is available. Custom non-standard endpoints retain the existing clip-command flow but do not expose the native history API.

## 8. Release gates

- [x] Externalize the main Studio script without changing its source contents.
- [x] Split the five original CSS blocks into five ordered files; each extracted file matches its original style block exactly.
- [x] Add and test a synchronous core utility module.
- [x] Pass Studio Node tests, production dependency audit, server syntax check and Deno Edge Function type-check on the code checkpoint.
- [x] Extract standalone CLIPS feature module with dependency-light factory and tests.
- [ ] Continue feature-factory extraction for the remaining Studio runtime.
- [x] Implement MOD CENTER pairing, scoped credential, server-side API bridge and revocation on isolated branches.
- [ ] Validate real pairing, permissions, channel ownership and revocation against connected accounts.
- [x] Mount the MOD CENTER unified chat and actual live player without replacing local scene preview on isolated branches.
- [ ] Validate real-time Twitch/YouTube behavior and mobile layout on device.
- [x] Integrate clip creation and history into Studio while retaining existing bot/API compatibility.
- [ ] Verify whether an advanced media editor exists before designing or advertising it.
- [x] Verify the CLIPS API main-branch build and integration-contract workflow; Studio and MOD CENTER branch CI are passing.
- [ ] Perform physical Android / Streamlabs Mobile acceptance tests.
- [ ] Obtain explicit production release approval before merge/deploy.

No production deploy or database/auth/credential changes were made during this checkpoint.


## CLIPS API compatibility checkpoint

The Studio integration uses the existing CLIPS API contracts:
- `GET /api/clips` for history.
- `GET /api/clips/:id` for lookup.
- `POST /api/clips` for authenticated clip creation.
- Bot-specific Nightbot, StreamElements, Wizebot and legacy routes remain unchanged.
The CLIPS API repository was not modified in this slice. Its main-branch `Build and verify` workflow passed on `69b0a69d3e2bdca682448ede13d9c1384c03f65e`, including backend compile, frontend JS validation and auth/PWA/integration contract checks.

## 9. MOD CENTER integration checkpoint

The isolated Studio and MOD CENTER branches now contain the first secure integration slice:
- MOD CENTER issues a per-user signed bearer credential with a 180-day lifetime, stores it encrypted in its existing `app_user_connections` vault, and supports rotation/revocation.
- Pairing is initiated from Studio through an authenticated popup with exact origin, one-time nonce and acknowledgement; a manual-copy fallback handles Android browsers that sever the opener. Studio encrypts the credential in its existing per-account connection store; it is not persisted in browser storage.
- Studio server proxies channels, message history, Twitch ingestion, YouTube polling, send, moderation, live status and remote revocation. The browser never calls the MOD CENTER API with the bearer credential.
- The MOD CENTER service validates user/channel ownership on every request. Chat messages are persisted in the existing `chat_messages` table; there is no second chat database.
- Studio's Deck + Chat surface now mounts the MOD CENTER chat module. A separate MOD CENTER page provides the actual broadcast player. The Studio scene-composition preview remains independent.
- The Deck + Chat feed merges all configured Twitch and YouTube channels simultaneously and can send to Twitch, YouTube or both. The channel selector on the MOD CENTER page controls only which broadcast is shown in the live player.
- Twitch messages enter the shared message table through anonymous IRC read plus authenticated server-side persistence; YouTube messages are polled and persisted through the existing encrypted YouTube vault.

### Validation completed
- Studio branch GitHub Actions: 28 tests passed, no failures.
- MOD CENTER branch GitHub Actions: 6 test files / 21 tests passed; production client, SSR and Nitro build passed.
- No new Supabase table or migration was retained; the existing encrypted connection vault is reused.

### Still required before release
- Real popup pairing and Google-login return on Android Chrome.
- Live Twitch/YouTube ingestion, send, delete, player and revocation tests with authorized channels.
- Physical Streamlabs Mobile acceptance and visual verification.
- Review/merge and production deployment only after explicit user approval.


## PWA update checkpoint

- Service worker cache version is v85.
- HTML, JavaScript and CSS are revalidated instead of being held in the previous one-hour browser cache, so the installed PWA can load the latest shell and feature modules after the update notice.
