# BOB LOST STUDIO — Monorepo import manifest

Status: source snapshot staged on `consolidation/monorepo-foundation`. This is not a production cutover.

## Imported source snapshots

| Destination | Source repository | Source ref | Files imported |
|---|---|---|---:|
| `apps/studio/` | `ttvboblost/Overlay` | `7ebcf3e89bcee9d28e5df7b4a2eed7042a49f779` | 49 |
| `apps/mod-center/` | `ttvboblost/boblostchats` | `cce38516e926f47d94c6fe4ced6841ca376ee8d9` | 164 |
| `services/clips-api/` | `ttvboblost/Api-Twitch-` | `69b0a69d3e2bdca682448ede13d9c1384c03f65e` | 22 |

Total staged source files: **235**.

## Deliberate exclusions

- `apps/mod-center/.env`: excluded. Environment-specific configuration must be supplied through deployment secrets/configuration, never copied into the consolidated source tree.
- `apps/mod-center/public/favicon.ico`: omitted from this API-based text snapshot because the available GitHub file transfer path did not support binary content. It must be restored from the source repository during the history-preserving Git migration.
- No build outputs, dependency installation folders, runtime databases, access tokens, or production secrets were imported.

## Runtime and deployment boundaries

- The original Studio root files remain in place so the existing Render root/build/start contract is not silently changed by this staging branch.
- `apps/studio/` is a snapshot of the Studio source at the recorded source ref.
- MOD CENTER and CLIPS retain their own package manifests, lock/config files, environment requirements, and runtime entry points in their new directories.
- No root workspace manager or dependency hoisting is enabled yet. Studio uses npm/Node, MOD CENTER uses its own Bun/Vite/TanStack toolchain, and CLIPS uses npm/TypeScript/Express.
- A single repository does not mean a single process, database, authentication provider, secret store, or deployment. Those boundaries remain separate.

## History preservation status

The staged directories preserve the exact source file contents from the recorded refs, but this API-based snapshot does **not** import the original Git commit graphs. The original repositories remain the authoritative history and rollback sources. Before declaring consolidation complete, perform a Git-native history-preserving subtree import (or equivalent) from all three repositories and verify the resulting commit ancestry. Do not delete, archive, or overwrite the source repositories.

## Validation still required

1. Restore the omitted binary favicon and compare source file manifests against the original refs.
2. Run Studio, MOD CENTER and CLIPS build/test workflows from their new paths without changing their dependency versions.
3. Adjust only path-sensitive configuration after the module builds pass.
4. Verify Render/Lovable deployment root settings independently; do not change production services during this branch.
5. Perform Android Chrome pairing/chat tests and Streamlabs Mobile output acceptance.
6. Obtain explicit approval before merge, production deploy, service cutover, database migration, or credential rotation.
