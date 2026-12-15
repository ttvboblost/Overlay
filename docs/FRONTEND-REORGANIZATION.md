# BOB LOST STUDIO — Frontend Reorganization

Status: discovery and architecture foundation. No production behavior, database, authentication, or deployment is changed by this document.

## Goals

- Keep the product name **BOB LOST STUDIO**.
- Reorganize the Studio frontend before integrating the three existing products.
- Preserve existing Studio, MOD CENTER, and CLIPS capabilities and their user data.
- Reuse the MOD CENTER chat as the single chat service presented in Studio.
- Reuse the MOD CENTER live-preview capability where technically appropriate, while keeping Studio scene composition and editing authoritative for scenes.
- Design mobile-first; desktop is an additional layout, not the source layout.

## Repositories and verified metadata

- Studio frontend/runtime repository: `ttvboblost/Overlay`, default branch `main`; working branch: `reorganization/frontend-foundation`.
- MOD CENTER repository: `ttvboblost/boblostchats`, default branch `main`, private.
- CLIPS API repository: `ttvboblost/Api-Twitch-`, default branch `main`.

The MOD CENTER repository metadata reports a zero-size repository while individual file retrieval returned source files. Treat repository completeness and branch contents as unresolved until a full tree/checkout can be verified. Do not infer that all MOD CENTER source is available from a few retrieved files.

## Current Studio observations

The Studio web repository is `Overlay` (not the Android `BobLost-Stream` repository). Initial source inspection found the main frontend in `public/index.html`, with existing scene/layer editing, a Studio preview element, chat iframe integration, mixer/deck, transitions, and PWA-related behavior. This is an initial inventory, not yet a complete feature audit.

## MOD CENTER chat findings

The retrieved `src/components/mod-center/chat.tsx` defines `ChatPage`. It currently:
- Loads workspace messages and channel history.
- Opens a Twitch IRC WebSocket and polls YouTube live chat.
- Merges and filters messages.
- Sends to Twitch, YouTube, or both.
- Exposes message deletion/moderation actions.
- Uses authenticated server functions for platform operations and workspace data.

This component must not simply be copied into Studio or exposed as a public iframe. It depends on MOD CENTER workspace data, authenticated server functions, connected platform accounts, and channel scope. Integration must preserve the authenticated user's identity and module permissions.

## Preview integration principle

Do not replace the Studio scene renderer with a generic live-video player. Keep two explicit preview modes:
1. **Scene preview:** Studio's current composition renderer, reflecting selected scene, layers, camera, overlays, and aspect ratio.
2. **Live preview:** MOD CENTER's actual stream/player preview, when the source implementation and supported embed/API contract are verified.

If the MOD CENTER preview is a live broadcast player rather than a scene renderer, it cannot by itself render unsent Studio scene edits. Share a preview shell/player component only if the source proves that it is reusable; otherwise integrate through a defined authenticated preview service or route.

## Target information architecture

- **Studio:** scenes, scene editor, preview, camera, overlays, transitions, audio mixer, control deck, recording, stream status.
- **Clips:** Twitch clip API, retrieval, processing/editing capabilities that the CLIPS backend actually supports, history and export.
- **Mod Center:** Twitch/YouTube moderation, unified chat, channel/account connections, moderation preferences.
- **Settings:** account, access, connections, preferences, and module-specific configuration.

Global header/status indicators must display real service state, not hard-coded ON AIR or module counts. Global clip action must call the existing CLIPS API only when the user's account is authorized and the API is available.

## Non-negotiable security and migration constraints

- Keep the three existing data stores and authentication systems independent during the first integration phase unless a later migration plan is reviewed and tested.
- Never treat matching email addresses alone as proof that two accounts belong to the same person. Account linking must be authenticated through the original identity providers.
- Do not expose OAuth access/refresh tokens, service-role keys, API secrets, or privileged server credentials in browser code.
- Enforce module access server-side; hiding navigation items is not authorization.
- Preserve tenant/channel scoping and existing RLS policies.
- No destructive schema changes, user migration, token migration, or production deploy as part of frontend restructuring.
- Work on feature branches and validate with build, lint, and tests before opening a pull request.

## Work sequence

1. Complete a source-level feature and route inventory for all three projects.
2. Verify the MOD CENTER source tree and identify the actual live-preview implementation and its contract.
3. Map Studio's current scene renderer, chat iframe, output route, deck, mixer, camera, transitions, and persistence.
4. Define shared integration contracts for chat and live preview, including identity, authorization, errors, and reconnect behavior.
5. Design and implement the mobile-first navigation and shell in this branch, preserving existing functionality.
6. Integrate shared chat through authenticated server-side boundaries; remove the duplicate Studio chat only after parity tests.
7. Integrate the MOD CENTER live preview without confusing live broadcast playback with local scene preview.
8. Run regression tests on scenes, output, camera, overlays, transitions, mixer, chat, clips, mobile PWA, and permissions.
9. Open a pull request for review. Do not merge or deploy production automatically.

## Current status

- Created branch `reorganization/frontend-foundation` from the current Studio `main`.
- No source code, database, credentials, production service, or deployment has been changed.
- Next implementation gate: finish and verify the full inventory and integration contracts before changing runtime components.
