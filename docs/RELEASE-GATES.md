# BOB LOST STUDIO — Release gates

This checklist is the release contract for the unified source tree. A green CI run is necessary but does not mean production acceptance.

## 1. Source and repository integrity

- [x] Keep the three original repositories intact as rollback/source-of-truth references.
- [x] Stage Studio, MOD CENTER and CLIPS source in one repository tree.
- [x] Keep each module's package manager and runtime isolated.
- [ ] Import CLIPS history with Git-native tooling and verify ancestry.
- [ ] Before importing MOD CENTER history, scan all historical commits/blobs for actual secrets and remediate any findings. The current tracked `.env` was inspected and contains only public Supabase client configuration; it remains excluded from the staged tree and does not, by itself, require credential rotation.
- [x] Preserve Studio's existing Git history in the current `Overlay` repository.
- [x] Compare source file manifests and blob hashes against the recorded source checkpoints; all 237 source-tree entries were accounted for (236 imported, one intentional `.env` exclusion).
- [ ] Decide and execute the final repository rename/creation to the product's approved repository name.

## 2. Automated validation

- [x] Studio root tests and server syntax.
- [x] MOD CENTER tests and production build.
- [x] CLIPS TypeScript build and frontend syntax.
- [x] Studio imported-module tests and syntax from `apps/studio/`.
- [x] Automated environment-file scan across all three imported module directories.
- [ ] Add runtime smoke tests for each module from its intended working directory.

## 3. Integration acceptance

### Studio ↔ MOD CENTER

- [ ] Pair a Studio owner session with the intended MOD CENTER account.
- [ ] Verify popup handshake and Android manual-copy fallback.
- [ ] Verify channel list, unified chat history, live status and polling.
- [ ] Send a chat message and confirm it appears once in the unified chat.
- [ ] Exercise moderation actions and confirm ownership/rate-limit enforcement.
- [ ] Revoke the bridge and confirm Studio can no longer call protected endpoints.
- [ ] Confirm the MOD CENTER broadcast player and Studio local scene preview remain separate.

### Studio output / Streamlabs Mobile

- [ ] Open the output URL in Streamlabs Mobile at the intended 720p / 2500 kbps configuration.
- [ ] Confirm the scene fills the entire canvas without black margins or stale frames.
- [ ] Switch scenes repeatedly and verify the output remains live.
- [ ] Verify transparent/empty scenes expose the captured gameplay.
- [ ] Verify image/GIF overlays, timer, stinger, camera and audio controls.
- [ ] Verify chat/deck controls on Android Chrome with the actual phone workflow.
- [ ] Confirm no QR codes, debug overlays, credentials or private links leak into output.

### CLIPS

- [ ] Run authenticated Twitch clip creation against a test account.
- [ ] Verify existing bot endpoint contracts for Nightbot, StreamElements and Wizebot.
- [ ] Verify clip history/lookup and Studio's server-side proxy.
- [ ] Confirm API keys remain hashed and Twitch tokens remain encrypted.
- [ ] Confirm per-user ownership boundaries and rate limits.

## 4. Production and data safety

- [ ] Map each production service to its final module root, build command and start command.
- [ ] Verify environment-variable names and secret references without copying secret values into Git.
- [ ] Verify Supabase project, RLS, OAuth redirect URLs and storage ownership.
- [ ] Verify CLIPS PostgreSQL connection, backups and session persistence.
- [ ] Plan rollback to the three original production services.
- [ ] Obtain explicit owner approval before merging, deploying, changing service roots, migrating data, rotating credentials or changing auth.
- [ ] Perform production cutover only after all integration and device gates pass.

## Non-negotiable boundaries

A source snapshot or passing CI does not authorize production cutover. Do not merge or deploy as part of automated preparation. Do not migrate databases, accounts, OAuth sessions, encrypted tokens or user data as part of source consolidation.
