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

- `apps/mod-center/.env`: excluded from the staged source tree. Its current contents were inspected in the private source repository: only Supabase project URL/ID and a public publishable client key, not a server-side secret. The file remains excluded so deployments use their own configuration.
- The current-file inspection does not prove that every historical commit is secret-free. A full historical scan remains required before any optional history import.

## Runtime and deployment boundaries

- Original Studio root files remain in place so the existing Render root/build/start contract is not silently changed.
- `apps/studio/` is a source snapshot at the recorded Studio ref.
- MOD CENTER and CLIPS retain their own package manifests, lock/config files, environment requirements and runtime entry points in their new directories.
- No root workspace manager or dependency hoisting is enabled. Studio uses npm/Node, MOD CENTER uses Bun/Vite/TanStack, and CLIPS uses npm/TypeScript/Express.
- One repository does not mean one process, database, authentication provider, secret store or deployment.

## CI validation

Workflow `.github/workflows/monorepo-modules.yml` validates four independent jobs: Studio root, imported Studio, MOD CENTER and CLIPS API. Latest four-job run for commit `6bf223959d84a75fa2f1421682a0bcd10434d7a7`: **success**, all four jobs passed.

## History and continuity

The staged snapshots do not import MOD CENTER and CLIPS Git commit ancestry. The owner has confirmed that full Git history is optional; continuity of existing user accounts and product data is mandatory. The three original repositories remain intact as reference and rollback sources.

Do not confuse Git history with product history. Existing users, clips, bot API keys, Twitch tokens, sessions, Studio rooms, scene state, MOD CENTER channels, chat messages, events, preferences, OAuth connections and ownership must remain associated with the same underlying accounts. Their source databases must not be replaced or reset as part of this source consolidation.

See `docs/ACCOUNT-CONTINUITY-AUDIT.md` for the identity models and safe continuity rules. This audit is code/schema-level only; live database row counts and authenticated continuity tests remain pending.

## Validation still required

1. Runtime smoke tests for each module from its staged directory.
2. Verify Render/Lovable deployment roots and environment configuration independently; do not change production services during this branch.
3. Compare production account/data ownership and sample records before any future data movement.
4. Perform Android Chrome pairing/chat/moderation tests and Streamlabs Mobile output acceptance.
5. Run authenticated CLIPS/Twitch and bot endpoint acceptance tests.
6. Complete the planned Studio visual redesign.
7. Obtain explicit approval before merge, production deploy, service cutover, database migration or credential rotation.
