# BOB LOST STUDIO — Monorepo import manifest

Status: source snapshots staged, file manifests and blob contents verified against all three source refs, and four-job module CI passing on `consolidation/monorepo-foundation`. This is not a production cutover.

## Imported source snapshots

| Destination | Source repository | Source ref | Files imported |
|---|---|---|---:|
| `apps/studio/` | `ttvboblost/Overlay` | `7ebcf3e89bcee9d28e5df7b4a2eed7042a49f779` | 49 |
| `apps/mod-center/` | `ttvboblost/boblostchats` | `cce38516e926f47d94c6fe4ced6841ca376ee8d9` | 165 |
| `services/clips-api/` | `ttvboblost/Api-Twitch-` | `69b0a69d3e2bdca682448ede13d9c1384c03f65e` | 22 |

Total staged source files: **236**. A recursive Git tree/blob-SHA comparison confirmed every staged file matches its source blob exactly. MOD CENTER's source tree contains 166 files; the one omitted file is the intentionally excluded `.env`.

## Deliberate exclusions

- `apps/mod-center/.env`: excluded from the staged source tree. I inspected the tracked file in the private source repository: it contains only the Supabase project URL/ID and a public publishable client key, not a server-side secret. These values are intentionally public client configuration, but the environment file itself remains excluded so deployments use their own configuration.
- This inspection does not prove that every historical commit is secret-free. Before importing the complete MOD CENTER history, scan all historical blobs/commits for actual secrets and remediate any findings. The current `.env` alone does not justify rotating credentials.

## Runtime and deployment boundaries

- The original Studio root files remain in place so the existing Render root/build/start contract is not silently changed by this staging branch.
- `apps/studio/` is a snapshot of the Studio source at the recorded source ref.
- MOD CENTER and CLIPS retain their own package manifests, lock/config files, environment requirements, and runtime entry points in their new directories.
- No root workspace manager or dependency hoisting is enabled yet. Studio uses npm/Node, MOD CENTER uses its own Bun/Vite/TanStack toolchain, and CLIPS uses npm/TypeScript/Express.
- A single repository does not mean a single process, database, authentication provider, secret store, or deployment. Those boundaries remain separate.

## CI validation

Workflow `.github/workflows/monorepo-modules.yml` validates four independent jobs:
- Studio root runtime: dependency installation, test suite and server syntax check passed.
- Imported Studio module: independent dependency installation, test suite, server syntax and environment-file exclusion across all three imported modules passed.
- MOD CENTER: frozen Bun install, Vitest suite and production build passed.
- CLIPS API: dependency installation, TypeScript compilation and frontend JavaScript syntax check passed.

Latest pull-request run: `49591987931` — **success**, all four jobs passed. The CI scans all three imported module directories and found no `.env` or non-template environment files.

## History preservation status

The staged directories preserve the source file contents from the recorded refs, but this API-based snapshot does **not** import the original Git commit graphs. An attempt to attach the source repository commit SHAs as additional parents was rejected by GitHub because those commit objects are not present in the destination repository. The original repositories remain the authoritative history and rollback sources. Before declaring consolidation complete, perform a Git-native history-preserving subtree import (or equivalent) from all three repositories and verify the resulting commit ancestry. Do not delete, archive, or overwrite the source repositories.

## Validation still required

1. Import the original commit graphs with Git-native tooling and verify ancestry.
2. Complete deeper runtime smoke tests for each service from its intended working directory.
3. Verify Render/Lovable deployment roots and environment configuration independently; do not change production services during this branch.
4. Perform Android Chrome pairing/chat/moderation tests and Streamlabs Mobile output acceptance.
5. Run authenticated CLIPS/Twitch and bot endpoint acceptance tests.
6. Complete the planned Studio visual redesign before the final user-facing release.
7. Obtain explicit approval before merge, production deploy, service cutover, database migration, or credential rotation.
