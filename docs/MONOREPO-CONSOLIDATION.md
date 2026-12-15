# BOB LOST STUDIO — Monorepo Consolidation

Status: initial source snapshot is staged in PR #16. CI validates the root Studio runtime, imported Studio module, MOD CENTER and CLIPS independently. Git-history preservation, runtime acceptance, device acceptance and production cutover remain pending.

## Objective

Consolidate Studio, MOD CENTER and CLIPS source under the single product name **BOB LOST STUDIO**, while preserving their current data ownership, authentication boundaries and independently deployable runtime services.

## Current repositories and source checkpoints

| Module | Source repository | Source checkpoint | Runtime |
|---|---|---|---|
| Studio | `ttvboblost/Overlay` | `7ebcf3e89bcee9d28e5df7b4a2eed7042a49f779` | Express/Node 20+, WebSocket, PWA and Streamlabs output |
| MOD CENTER | `ttvboblost/boblostchats` | `cce38516e926f47d94c6fe4ced6841ca376ee8d9` | React 19, TanStack Start, Vite, Supabase, Bun |
| CLIPS | `ttvboblost/Api-Twitch-` | `69b0a69d3e2bdca682448ede13d9c1384c03f65e` | TypeScript/Express, PostgreSQL, Twitch OAuth/Helix |

## Staged repository layout

The isolated branch `consolidation/monorepo-foundation` stages 236 source files:

```text
bob-lost-studio/
  apps/
    studio/          # Studio source snapshot
    mod-center/      # MOD CENTER source snapshot
  services/
    clips-api/       # CLIPS API source snapshot
  docs/
    architecture/
    operations/
    migration/
```

The original Studio files remain at the repository root during this transition so the existing Render root/build/start contract is not silently changed. The source manifest and exact exclusions are documented in `MONOREPO-IMPORT-MANIFEST.md`.

PR: https://github.com/ttvboblost/Overlay/pull/16

## CI added for the staged paths

`.github/workflows/monorepo-modules.yml` validates each runtime independently:
- Studio root: npm dependency install, tests and server syntax.
- Imported Studio (`apps/studio`): independent npm dependency install, tests, server syntax and environment-file exclusion check.
- MOD CENTER: frozen Bun dependency install, Vitest and production build.
- CLIPS: npm dependency install, TypeScript build and frontend syntax.

The earlier three-module CI run passed. The imported Studio job was added after review because the earlier workflow tested only the root Studio copy; the four-job workflow must pass before this gate is considered complete. See `docs/RELEASE-GATES.md` for the full acceptance checklist.

## Why the services remain separate

- Studio remains the Streamlabs output and scene-composition runtime.
- MOD CENTER remains the owner of unified Twitch/YouTube chat, moderation, its Supabase workspace and actual live-broadcast player.
- CLIPS remains the owner of Twitch clip API, OAuth and PostgreSQL data.
- No root workspace manager or dependency hoisting has been enabled yet; the modules have different package managers and build requirements.
- No database, account, token, session, RLS or encrypted vault migration is included.

## Git history limitation

The current snapshot preserves source contents but not the source repositories' original commit graphs. GitHub rejected external source commits as additional parents because those commit objects are not present in the destination repository. The original repositories remain intact. The MOD CENTER source checkpoint contains a tracked `.env`, which remains excluded from the staged tree. I inspected its current contents: only public Supabase client configuration (project URL/ID and publishable key), with no server-side secret. That file alone does not require credential rotation. Before importing the full MOD CENTER history, run a complete historical secret scan and remediate any actual secrets found. A Git-native subtree/history import is still required before the monorepo can be called history-preserving or complete.

## Next technical gates

1. Confirm all four CI jobs pass, including the independently staged Studio copy.
2. Compare every staged file path/content against each recorded source checkpoint.
3. Import CLIPS history with Git-native tooling. For MOD CENTER, first scrub `.env` and any secrets from every historical commit and rotate exposed credentials; a direct subtree import is prohibited because the source checkpoint tracks `.env`. Studio's original Git history already exists in this `Overlay` repository.
4. Test each module's runtime from the new directory paths, including Lovable/Supabase config and Render service roots.
5. Complete Android Chrome pairing, real Twitch/YouTube chat/moderation and Streamlabs Mobile output tests.
6. Complete CLIPS authenticated integration tests and verify bot endpoint compatibility.
7. Decide the final repository identity/name; this PR is still hosted in `ttvboblost/Overlay`.
8. Obtain explicit approval before merge, production deploy, service cutover, database migration or credential rotation.
