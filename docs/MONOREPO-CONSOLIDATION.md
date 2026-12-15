# BOB LOST STUDIO — Monorepo Consolidation

Status: initial source snapshots are staged in PR #16. The four-job CI passes. Account continuity, runtime acceptance, device acceptance and production cutover remain pending.

## Objective

Consolidate Studio, MOD CENTER and CLIPS source under the single product name **BOB LOST STUDIO**, while preserving current accounts, product data, authorization boundaries and independently deployable runtime services.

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
    ACCOUNT-CONTINUITY-AUDIT.md
    architecture/
    operations/
    migration/
```

The original Studio files remain at the repository root during this transition so the existing Render root/build/start contract is not silently changed. The source manifest and exclusions are documented in `MONOREPO-IMPORT-MANIFEST.md`.

PR: https://github.com/ttvboblost/Overlay/pull/16

## CI added for staged paths

`.github/workflows/monorepo-modules.yml` validates each runtime independently:
- Studio root: npm dependency install, tests and server syntax.
- Imported Studio (`apps/studio`): independent npm dependency install, tests, server syntax and environment-file exclusion check.
- MOD CENTER: frozen Bun dependency install, Vitest and production build.
- CLIPS: npm dependency install, TypeScript build and frontend syntax.

The four-job CI passed on the monorepo audit commit `b57318285b22f61cfa894d71eead67e9955baa46` (run `49596543681`) and again on the public Google signup branch (run `49597327997`), both 4/4. The signup tests cover new-user provisioning, owner-role preservation, disabled-account blocking and Google-subject takeover protection. See `docs/RELEASE-GATES.md`.

## Account and data continuity

The owner has clarified that the continuity of existing accounts and their data is the requirement; preserving every source Git commit is optional. The original repositories will remain intact as references and rollback sources.

The applications currently have distinct identity stores:
- Studio: Google identity bound by `google_sub` and normalized email in its Supabase tables.
- MOD CENTER: Supabase Auth UUID; channels, chat, events, preferences and provider credentials are scoped to that UUID.
- CLIPS: PostgreSQL internal `users.id` linked to stable Twitch `twitch_user_id`; existing clips and bot API keys are owned by that internal ID.

Studio and MOD CENTER both use Google but still have different internal user IDs and databases. CLIPS uses Twitch OAuth. A shared email does not automatically make these three records one technical identity. Preserve each source of truth; use explicit, verified account linking if a unified identity layer is needed. Never recreate accounts or infer ownership from display names.

See `docs/ACCOUNT-CONTINUITY-AUDIT.md` for the code-level account mapping and safe migration rules.

## Runtime boundaries

- Studio remains the Streamlabs output and scene-composition runtime.
- MOD CENTER remains the owner of unified Twitch/YouTube chat, moderation, its Supabase workspace and actual live-broadcast player.
- CLIPS remains the owner of Twitch clip API, OAuth and PostgreSQL data.
- No root workspace manager or dependency hoisting is enabled yet; the modules have different package managers and build requirements.
- No database, account, token, session, RLS or encrypted vault migration is included.

## Git history

The staged directories preserve the exact source contents at the recorded checkpoints but do not import the original MOD CENTER and CLIPS commit graphs. This is acceptable under the owner's stated priority, provided original repositories remain intact and product accounts/data are preserved. Studio's existing Git history remains in `Overlay`. A historical secret scan is still required before considering any future MOD CENTER history import; the currently inspected `.env` contains only public Supabase client configuration and remains excluded from the staged tree.

## Next technical gates

1. Finish code-level review and test coverage for all module entry points and integration contracts.
2. Verify each module runs from its staged directory with its intended configuration.
3. Verify account continuity and production data ownership against live systems without altering them.
4. Complete Android Chrome pairing, real Twitch/YouTube chat/moderation and Streamlabs Mobile output tests.
5. Complete CLIPS authenticated integration tests and verify bot endpoint compatibility.
6. Complete the planned Studio visual redesign before final user-facing release.
7. Decide the final repository identity/name; this PR is still hosted in `ttvboblost/Overlay`.
8. Obtain explicit approval before merge, production deploy, service cutover, database migration or credential rotation.


## Studio public access model

Studio is public as a product: anyone can reach the login page and create an account with Google. The dashboard and private APIs always require a verified Google session. A first verified login provisions a `user` account and an isolated room; existing account roles, disabled status, Google subject bindings, room ownership and historical data are preserved. Streamlabs/OBS output remains intentionally public by room key and exposes only the sanitized public-state projection.
