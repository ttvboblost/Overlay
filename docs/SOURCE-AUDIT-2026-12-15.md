# BOB LOST STUDIO — Source Audit (15 Dec 2026)

This audit is based on the current GitHub default-branch source trees and the Studio reorganization branch. It records implemented behavior separately from ideas in the visual reference. No production deployment, database migration, OAuth change, or credential change was performed.

## 1. Studio — ttvboblost/Overlay

### Verified application shape
- Node.js 20+, Express 4, WebSocket server; static PWA frontend is plain HTML/CSS/JavaScript in public/.
- Main control interface: public/index.html (large single-file application).
- Separate pages include login, welcome, support, chat, countdown, scene editor, boot and admin support.
- Output is served from the same application and is intended to be a transparent browser source for Streamlabs Mobile.
- Supabase Edge Function is used for room-state synchronization; the README describes per-room serialized persistence and a hashed room key.
- Current server middleware protects main app and studio routes by reading a Studio session and validating it with the sync function. This conflicts with an older README paragraph claiming there is no login/token validation; reconcile documentation after the session contract is fully inspected.

### Verified UI/runtime capabilities
- Dashboard navigation and deck/chat fullscreen mode.
- Scene and layer editor with touch/pointer dragging and resize handles.
- Scene orientation support, image/GIF assets, text, external iframe widgets and countdown layers.
- Native camera capture through getUserMedia, WebRTC signaling and camera layer composition.
- Output renderer contains branches for countdown, text, camera, iframe and image layers.
- Audio signaling/output and transition-audio handling are present in the main frontend.
- PWA manifest, service worker and update-notice logic are present.
- Main frontend still contains a Streamlabs chat iframe/configuration path, separate from MOD CENTER's message pipeline.
- Studio already has a backend clip proxy at POST /api/clip. It reads the user's Studio session, obtains the CLIPS credential from the server-side connection store, and applies per-account rate/in-flight guards. Reuse and test this boundary instead of adding a browser-held API key.

### Known gaps requiring functional verification
- README says output does not render camera layers, but current frontend contains camera output rendering and WebRTC output stream handling. Test /output/:key before treating camera output as complete.
- Studio composition preview and output renderer are not the same thing as a broadcast player. Preserve scene-edit preview.
- Verify camera continuity, audio transport, transparent output, GIF animation, iframe provider restrictions, portrait output and Streamlabs Mobile on physical Android devices.
- Inspect event handlers and persistence paths before moving code out of the large HTML file.

## 2. MOD CENTER — ttvboblost/boblostchats

### Verified stack and structure
- React 19, TanStack Start/Router, Vite 8, Tailwind CSS 4, Supabase/Lovable Cloud, TanStack Query and Vitest.
- Authenticated route tree includes dashboard, chat, channels, moderation/live workspace, connections, settings and events.
- Recursive Git tree returned a complete, non-truncated source tree; repository size metadata is unreliable.

### Verified unified chat
- src/components/mod-center/chat.tsx exports ChatPage.
- Twitch messages arrive through Twitch IRC WebSocket; YouTube chat is polled through authenticated server functions.
- Messages are merged, filtered and retained in a bounded in-memory view; Twitch message batches are persisted.
- Sends can target Twitch, YouTube or both; platform-specific delete/moderation operations are available.
- Chat uses workspace/channel data and authenticated server functions. It is not a standalone public widget and cannot safely be copied into Studio as client-only code.

### Verified live player / preview
- src/components/mod-center/moderation-workspace.tsx exports ModerationWorkspace.
- It loads selected channels and live status via channelLiveOptions.
- It creates the official Twitch player URL (including current browser hostname as required parent) or YouTube embed URL, then renders an iframe.
- It can switch the displayed platform when both Twitch and YouTube channels are selected.
- The same workspace renders ChatPage alongside the player.
- This is a live-broadcast player, not a renderer for Studio's unsent/selected scene composition. Reuse it as the live-watch experience while Studio retains its scene-composition preview.

### Integration constraints
- MOD CENTER routes and server functions depend on their own authenticated Supabase/Lovable session and workspace/channel permissions.
- A direct iframe or copied React component does not establish a trusted Studio identity. Integration needs an explicit server-side identity/authorization bridge or properly authenticated shared service contract.
- Do not expose Supabase tokens or platform OAuth tokens to the Studio browser. Matching email addresses alone do not prove account ownership.

## 3. BOB LOST CLIPS — ttvboblost/Api-Twitch-

### Verified stack and API
- TypeScript, Express, PostgreSQL, Express sessions and Twitch Helix/OAuth.
- Twitch account tokens are encrypted with AES-256-GCM in the database.
- API keys are user-specific; only hashes are stored.
- API supports user login through Twitch OAuth, per-user keys, clip creation, clip history and individual clip lookup.
- Integrations include Nightbot, StreamElements, Wizebot and a legacy endpoint.
- POST /api/clips accepts an optional name and delay flag using a strict schema; result is asynchronous.
- GET /api/clips/streamelements?key=... and related bot routes return plain text for chat integrations.
- Project has its own PWA frontend in public/index.html, public/app.js and public/styles.css.

### Visual-reference mismatch
The PDF's proposed advanced editor (timeline/cropping, 16:9 and 9:16 editing, captions, facecam split and export queue) is not established by the API source audit. The inspected API is a Twitch clip creation/history platform. Verify the complete frontend and any media-processing backend before implementing or advertising those editor capabilities.

## 4. Target product navigation
1. STUDIO — scene composition, camera, overlays, transitions, audio, deck, output and Studio scene preview.
2. CLIPS — existing Twitch clip creation, API-key integrations, history and details; advanced media editing only if verified and implemented.
3. MOD CENTER — channels, live player, unified Twitch/YouTube chat, moderation, platform connections and preferences.
4. CONFIGURAÇÕES — account, permissions, connections and app preferences, with each service retaining its current source of truth during the first integration phase.

## 5. Integration design decisions

### Chat
- MOD CENTER remains the sole source of truth for unified Twitch/YouTube chat.
- ChatPage is reusable inside MOD CENTER's own shell; it is not presently a published external SDK or public API.
- Preferred safe route: expose a narrowly scoped server-side integration endpoint/service in MOD CENTER (or a dedicated shared backend) that authenticates a short-lived Studio session, resolves the linked MOD CENTER user/workspace, checks channel permissions, and brokers reads/sends/moderation. Studio must not receive platform access tokens.
- If a secure identity bridge cannot be established without changing existing auth assumptions, keep the existing Studio chat integration temporarily rather than weakening authentication. Remove it only after parity and authorization tests pass.

### Preview
- Keep Studio's local scene composition preview.
- Use MOD CENTER's ModerationWorkspace / official player behavior for live broadcast viewing.
- Make the distinction explicit (e.g. modes Cena and Transmissão ao vivo); do not claim the live player displays local unsaved scene edits.

### Clips
- Keep existing CLIPS service, Twitch OAuth identity, API-key hashing, token encryption and user-isolated PostgreSQL data.
- Studio's clip action must use an authenticated server-to-server request or a narrowly scoped user API key stored server-side. Never place a long-lived API key in browser JS, public overlays or logs.
- Preserve current bot URLs and compatibility routes.

## 6. Implementation and release gates
- [x] Create isolated Studio feature branch.
- [x] Record initial architecture foundation.
- [x] Inspect source trees for all three repositories.
- [x] Confirm MOD CENTER live-player implementation and distinguish it from Studio scene preview.
- [x] Verify CLIPS API routes and current scope.
- [ ] Complete per-feature Studio event-handler and persistence inventory.
- [ ] Reconcile Studio README vs current session/camera implementation.
- [ ] Define and test authenticated cross-product identity mapping.
- [ ] Implement mobile-first shared shell in the feature branch.
- [ ] Integrate chat via server-side authenticated boundary and parity tests.
- [ ] Integrate live-player view without replacing scene preview.
- [x] Identify existing Studio-to-CLIPS server-side credential boundary (POST /api/clip); regression-test it before UI reuse.
- [ ] Connect the CLIPS UI through the existing server-side boundary and verify per-user credential mapping.
- [ ] Run build, lint, unit, integration and PWA checks for all projects.
- [ ] Perform physical Android / Streamlabs Mobile acceptance testing.
- [ ] Review diff, open PR, and deploy only after explicit production release approval.


## 7. Frontend extraction checkpoint

The first structural extraction is now present on the feature branch:
- `public/index.html` reduced from approximately 260.8 KB to 14.8 KB of document markup.
- The main application script is now `public/studio-app.js` (approximately 136.1 KB), loaded at the original execution point.
- The five original CSS blocks were consolidated into `public/studio.css` (base rules) and `public/studio-overrides.css` (the final override cascade).
- A source comparison against the original `main` HTML confirmed the extracted application script is byte-for-byte identical after trimming the original surrounding tag whitespace. The five CSS blocks also match the extracted CSS contents in order.
- The main app script contains 59 named functions. The largest dependency clusters are audio/microphone, scene/output rendering, chat/deck, camera/WebRTC, editor and asset management. These remain inside the original application closure for now; splitting them into independent runtime modules before mapping their shared state would risk breaking lexical dependencies.
- The main Studio server currently exposes 35 Express route/middleware registrations, including Google OAuth/session validation, room state/assets, support, clip proxy, chat views/config, countdown, studio, output and audio routes.
- The existing deck clip action calls only `POST /api/clip`; the server validates the Studio session, obtains the CLIPS credential server-side, enforces a 30-second per-account rate limit and one in-flight request per account, then proxies the configured bot endpoint. The browser does not receive the stored API key.

### Validation note
The first CI run exposed stale test assumptions about the old HTML location and over-escaped reference patterns. Those tests were corrected to read the extracted application file and use direct reference-count assertions. The updated commit `3b8cd46f31910ae3d4ce064dfe6630c22f202755` completed the GitHub Actions workflow successfully: dependency install, production dependency audit, Node server syntax check, all Node tests, and Deno type-check for the Studio sync Edge Function passed. Physical Android/Streamlabs runtime acceptance remains pending.


### Follow-up: CSS and core module boundaries

The CSS layer is now split into five standalone files that correspond to the five original style blocks:
- `studio-base.css`
- `studio-startup.css`
- `studio-deck.css`
- `studio-layout.css`
- `studio-final-overrides.css`

The first three load before the main application; the final two load after it, preserving the original cascade positions. The former consolidated `studio.css` and `studio-overrides.css` files were removed after the HTML references were switched.

A first synchronous JavaScript core boundary was also introduced:
- `public/studio-core.js` owns safe localStorage read/write helpers, HTML escaping, HTTPS/image validation, animated-GIF detection and countdown formatting.
- `public/index.html` loads it before `studio-app.js`.
- The app obtains the helpers from the frozen `window.BobLostStudioCore` namespace, preserving classic-script startup order and avoiding a deferred ES-module timing change.
- Each of the five new CSS files was compared with its corresponding original style block; all five matched exactly.
- Tests exercise both normal storage and browsers where storage access throws.

This is intentionally a small first extraction. The rest of the application remains inside its original closure until its shared state and event dependencies are mapped; no broad module split has been forced. The expanded core helper tests, responsive landscape/portrait canvas geometry tests and five-file CSS ordering test passed in GitHub Actions on code checkpoint `c157c6ec6ca6998b9e30ac7d1508d37c400340c7`. The same run passed dependency audit, server syntax validation and Deno type-check.


### Follow-up: CLIPS credential handling

The Studio connection screen now accepts a per-account CLIPS API key in a password field. The server encrypts it using the existing AES-256-GCM connection-secret mechanism and stores it in the existing `studio_connections.secret_ciphertext` field. The clip proxy decrypts the value only on the server and sends it to the configured CLIPS endpoint; browser JavaScript never receives the key.
The authenticated Studio proxy now uses the native CLIPS API for accounts with a key on the official Bob Lost Clips host, and provides server-side history and individual-clip lookup routes for the future CLIPS workspace. The existing deck button now reports when the API accepted a clip request for processing. Custom non-standard hosts retain the prior bot-compatible endpoint behavior.
The Studio dashboard now includes a dedicated CLIPS page backed by these proxies. It loads the authenticated history, links to Twitch clips/edit URLs, requests new clips and checks availability. This is the first UI integration checkpoint; the later unified-shell redesign can restyle this page without changing its server contract.
The page is isolated in `public/studio-clips.js`, loaded synchronously before the main app and mounted through a small factory. The main app retains only the navigation binding; the feature module owns its page DOM, history loading, availability checks and create action.

For compatibility, a legacy `key=` query parameter in a saved CLIPS endpoint is masked in the connection response, extracted server-side, and migrated to the encrypted secret field when that connection is saved again. Connection list/save/reveal responses are marked `Cache-Control: no-store`. The standard endpoint continues to use the server-managed environment key when no per-account key is stored.

Regression coverage was added in `tests/clip-credential-contract.test.mjs`. GitHub Actions passed the complete Studio workflow on code checkpoint `c1d0794b5628b2ddd8b39a9f1e9246461798b3f5`, including `npm test`, dependency audit, server syntax and Deno Edge Function type-check. No database schema migration was needed.

## Safety status
No production code was deployed. No database or user records were modified. No credentials were read out or changed. No authentication system was weakened. This audit records unresolved gaps rather than presenting them as completed functionality.

### Follow-up: MOD CENTER integration

The Studio branch now contains a dedicated `public/studio-mod-center.js` module. The existing Deck + Chat pane mounts this module as its chat surface; the old Upstream/eArena chat switcher is no longer the active Studio chat. A separate MOD CENTER page provides channel selection and an actual broadcast player. The Deck + Chat feed merges all configured Twitch and YouTube channels simultaneously and can send to Twitch, YouTube or both. The local Studio scene-composition preview is unchanged.

The Studio server exposes authenticated proxies for channel listing, message history, YouTube chat polling, Twitch IRC message ingestion, send, moderation, live status and remote revocation. The bearer credential is read from the Studio account's encrypted connection record and is never returned to the browser by Studio APIs. The existing secret-reveal route is restricted to CLIPS connections and refuses to reveal the MOD CENTER token. The Studio Sync function accepts the new `mod-center` connection kind.

The MOD CENTER branch issues a signed per-user credential, encrypts it using the existing `app_user_connections` vault, supports rotation and revocation, and checks channel ownership before chat actions. Both Studio and MOD CENTER persist to the existing MOD CENTER `chat_messages` table. No new table or migration was retained. The YouTube broadcast lookup is cached for non-owned channels to avoid repeatedly paying for expensive search requests.

GitHub Actions passed for the Studio integration checkpoint: 28 tests, 0 failures. MOD CENTER GitHub Actions passed 6 test files / 21 tests and production client, SSR and Nitro builds. The code is still isolated in draft PRs; no production deployment, database migration, token issuance or credential change was performed.

Runtime acceptance remains open: Android Chrome popup pairing (including Google-login return), Twitch IRC persistence, YouTube chat polling/quota, sending/moderation, remote revocation and Streamlabs Mobile layout/output must be tested with real connected channels and devices.


### CLIPS API compatibility checkpoint

The CLIPS API repository remains unchanged in this integration slice. The Studio server maps its history proxy to the API's existing `GET /api/clips`, clip lookup to `GET /api/clips/:id`, and clip creation to authenticated `POST /api/clips`. Existing Nightbot, StreamElements, Wizebot and legacy bot routes remain untouched. The current CLIPS API main-branch workflow `Build and verify` passed on commit `69b0a69d3e2bdca682448ede13d9c1384c03f65e`, including backend compilation, frontend JavaScript validation and auth/PWA/integration contract checks.

The static asset policy now revalidates HTML, JavaScript and CSS instead of serving the reorganized app from a one-hour browser cache. The service worker cache version was bumped to v85 so installed PWA clients can receive the integration update.
