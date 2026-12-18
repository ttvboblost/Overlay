# Supabase migration ledger — Bob Lost Studio

This document records the migration-history drift observed during the production audit. It is intentionally documentation-only: it does not execute DDL, rewrite the Supabase migration ledger, or alter application tables.

## Live Supabase project

Project: `wxhmdvbsktdtdtzeweru` (`bob-lost-studio`).

The Supabase migration ledger currently reports these nine applied migrations:

| Applied version | Applied migration name |
|---|---|
| `20261130030303` | `create_private_studio_rooms` |
| `20261130165235` | `secure_studio_admin_and_allow_audio_assets` |
| `20261204031909` | `add_studio_owner_accounts_and_preserve_existing_room` |
| `20261204031928` | `add_server_verified_studio_sessions` |
| `20261204033055` | `enforce_one_studio_room_per_user` |
| `20261204033105` | `revoke_public_access_from_studio_identity_tables` |
| `20261204033325` | `add_private_studio_support_center` |
| `20261204033737` | `add_per_user_studio_connections` |
| `20261204034520` | `store_encrypted_private_room_key` |

## SQL files currently versioned at the repository root

The production Render service runs from the repository root. The root migration directory currently contains:

- `20261204033300_add_studio_multiuser_auth.sql`
- `20261204033400_secure_studio_account_tables.sql`
- `20261204033500_add_private_studio_support_center.sql`
- `20261204033600_add_per_user_connections.sql`
- `20261204033700_store_encrypted_private_room_key.sql`
- `20261204034600_seed_real_studio_owner_safely.sql`

These filenames and versions do not match the live Supabase migration ledger one-to-one. Do not infer that a root SQL file is unapplied solely because its filename differs from the live ledger, and do not replay the root directory against production to "repair" the history.

## Imported module / staged migration

`apps/studio/supabase/migrations/20261215190000_add_native_mod_center.sql` exists only in the imported module. It is staged and is **not** part of the live nine-migration ledger.

Production and staging currently share this Supabase project. Do not apply that staged migration, and do not create MOD CENTER schema objects through it, until staging has a separate Supabase project or an explicitly reviewed isolation plan.

## Safe reconciliation policy

1. Treat the live Supabase migration ledger above as the record of what has been applied.
2. Keep the existing applied ledger unchanged; do not fabricate historical migration rows.
3. Before any future DDL, compare the target schema with the SQL's intended effects and write a new forward-only migration with a new version.
4. Run schema and RLS checks against an isolated staging database before applying any production DDL.
5. Keep this file updated whenever a migration is applied or the root SQL history is intentionally consolidated.

## Upload-size alignment (verified separately)

The `studio-assets` storage bucket limit is 50 MiB. Production `studio-sync-v2` enforces 50 MiB, and the deployed `studio-sync-staging` function was updated to enforce the same 50 MiB limit. The staged SQL migration above was not applied.
