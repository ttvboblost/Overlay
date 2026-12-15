# MOD CENTER data migration handoff

Updated: 2026-12-15

This document records the scope and safety constraints of the MOD CENTER export metadata supplied for the Studio consolidation. It is not a database backup and does not authorize a production migration.

## Export manifest (metadata supplied with the export)

| Dataset | Rows | Distinct original IDs |
| --- | ---: | ---: |
| `user_channels` | 12 | 12 |
| `chat_messages` | 134 | 134 |
| `system_events` | 7 | 7 |
| `oauth_requests` | 4 | 4 |

The supplied manifest includes SHA-256 digests for the CSV files and the SQL export. The actual CSV/SQL files must be available to the migration operator before those digests can be independently verified. No row contents, channel identifiers, chat text, account UUIDs, or credentials are copied into this repository document.

## Scope limitations

The export covers only the four datasets above. It does not include the remaining database, authentication accounts, profiles, permissions, connector credentials, or a complete service backup. The four OAuth request rows are historical and expired; importing them does not reactivate an authorization.

## Required migration safeguards

1. Inspect the Studio destination schema, constraints, RLS policies, functions, and triggers before writing anything.
2. Take and verify a destination backup before any write.
3. Verify the original account by its immutable provider identity and UUID. Never associate records by email coincidence or mass-rewrite IDs.
4. Check every primary-key and unique-key collision explicitly. Do not overwrite Studio records or silently ignore conflicts.
5. Review the SQL against the actual destination schema. Do not run the previously supplied structure-replacement script; it may replace Studio triggers/functions and apply broad grants.
6. Execute the reviewed data import transactionally with stop-on-error behavior, then run the supplied validation SQL and compare every imported row against the original CSVs.
7. Confirm authenticated application behavior, RLS isolation, channel ownership, and chat history before changing any production traffic.

## YouTube Storage blocker

The private object `oauth-vault/<original-account-id>/youtube.bin` was reported as HTTP 403 and was not included in the export. Do not create a placeholder object or insert metadata into `storage.objects`. Obtain the original bytes through authorized access to the source Storage service, upload them through the destination Storage API to a private bucket, and verify byte length and SHA-256.

Continuity of the encrypted YouTube authorization also requires the same `YOUTUBE_VAULT_SECRET` and compatible OAuth configuration to be transferred through secure environment configuration, never through source code, chat, or this repository. Until the original object and key continuity are verified, YouTube reconnection must be treated as unresolved.

## Current state

- No source or destination database was modified by this handoff.
- No migration SQL was executed.
- No YouTube Storage object or token was recovered.
- Production deployment and service cutover remain blocked pending the safeguards above.
