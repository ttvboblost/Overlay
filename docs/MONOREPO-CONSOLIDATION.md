# BOB LOST STUDIO — Monorepo Consolidation

Status: initial source snapshot is staged in PR #16. Module CI passed. Git-history preservation, device acceptance and production cutover remain pending.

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

`.github/workflows/monorepo-modules.yml` validates each module separately:
- Studio root: npm dependency install, tests and server syntax.
- MOD CENTER: frozen Bun dependency install, Vitest and production build.
- CLIPS: npm dependency install, TypeScript build and frontend syntax.

The first full run completed successfully (Studio, MOD CENTER and CLIPS jobs all passed). A later commit restored the MOD CENTER binary favicon and updated the manifest; CI is being rerun on that final tree.

## Why the services remain separate

- Studio remains the Streamlabs output and scene-composition runtime.
- MOD CENTER remains the owner of unified Twitch/YouTube chat, moderation, its Supabase workspace and actual live-broadcast player.
- CLIPS remains the owner of Twitch clip API, OAuth and PostgreSQL data.
- No root workspace manager or dependency hoisting has been enabled yet; the modules have different package managers and build requirements.
- No database, account, token, session, RLS or encrypted vault migration is included.

## Git history limitation

The current snapshot preserves source contents but not the source repositories' original commit graphs. GitHub rejected external source commits as additional parents because those commit objects are not present in the destination repository. The original repositories remain intact. A Git-native subtree/history import is still required before the monorepo can be called history-preserving or complete.

## Next technical gates

1. Re-run CI after favicon restoration and confirm all three jobs pass.
2. Compare every staged file path/content against each recorded source checkpoint.
3. Import the original commit graphs with Git-native tooling and verify ancestry.
4. Test each module's runtime from the new directory paths, including Lovable/Supabase config and Render service roots.
5. Complete Android Chrome pairing, real Twitch/YouTube chat/moderation and Streamlabs Mobile output tests.
6. Obtain explicit approval before merge, production deploy, service cutover, database migration or credential rotation.
