# BOB LOST STUDIO — Monorepo Consolidation Plan

Status: architecture checkpoint only. No repository history, production service, database, account, credential or deployment has been moved.

## Objective

Consolidate the Studio, MOD CENTER and CLIPS source projects into one repository named **BOB LOST STUDIO**, without turning their current independent data stores and deployment responsibilities into one unsafe shared runtime.

## Source projects

| Module | Current repository | Runtime |
|---|---|---|
| Studio | `ttvboblost/Overlay` | Express/Node 20+, WebSocket, PWA and Streamlabs output |
| MOD CENTER | `ttvboblost/boblostchats` | React 19, TanStack Start, Vite, Supabase |
| CLIPS | `ttvboblost/Api-Twitch-` | TypeScript/Express, PostgreSQL, Twitch OAuth/Helix |

## Proposed repository layout

```text
bob-lost-studio/
  apps/
    studio/          # Studio PWA, scene editor and Streamlabs output
    mod-center/      # React/TanStack chat, moderation and live player
  services/
    clips-api/       # Existing CLIPS API and bot-compatible endpoints
  packages/
    contracts/       # Only versioned, platform-neutral API/event contracts
  docs/
    architecture/
    operations/
    migration/
  package.json       # Workspace orchestration; module-local scripts remain
```

The proposed layout is a destination, not a claim that the repositories have already been moved. Exact paths must be reconciled against complete source trees before any file is copied.

## Migration strategy

1. **Complete Studio frontend redesign and Android acceptance first.** Keep the current Streamlabs output contract stable.
2. **Verify complete source trees.** Inventory tracked files, ignored files, workflows, build scripts, runtime entry points, environment-variable names, deployment settings and generated assets in all three repositories.
3. **Create an isolated consolidation branch/repository.** Preserve Git history for each source using history-preserving subtree imports (or an equivalent verified Git-history method), not a flattened copy.
4. **Add workspace orchestration only after imports.** Keep each app/service's own lockfile/build/test requirements understood before introducing root scripts. Avoid dependency deduplication that changes runtime behavior.
5. **Preserve service boundaries.** Studio, MOD CENTER and CLIPS remain separately deployable processes even inside one repository. Each keeps its own environment variables, health checks, scaling and rollback path.
6. **Keep identity and storage boundaries.** Do not combine Supabase projects, PostgreSQL data, OAuth identities, sessions, RLS policies or encrypted token vaults during source consolidation.
7. **Use explicit internal contracts.** Shared TypeScript types may describe APIs/events, but must not replace server-side authorization or duplicate platform credentials.
8. **Run module-specific and end-to-end regression tests.** Verify Studio output in Streamlabs Mobile, MOD CENTER pairing/chat/moderation/live player, and CLIPS API plus bot endpoints.
9. **Cut over only after a separate approval.** Keep the original repositories and Render/Lovable services available until the new monorepo builds, deploys and passes Android acceptance. No automatic production switch.

## Non-negotiable safeguards

- No deleting or overwriting source repositories during import.
- No production deploy or DNS/service cutover in the consolidation branch.
- No database/schema or user-account migration as a side effect of moving source code.
- No secrets in Git, build artifacts, browser bundles or shared package defaults.
- No assumption that one root build means one runtime or one deployment.
- Preserve bot endpoint compatibility and the Studio Streamlabs output URL contract until an explicitly approved replacement exists.

## Current blocker / next execution gate

The integration branches contain the first API bridge and Studio frontend extraction, but real Android pairing, live platform behavior and Streamlabs Mobile acceptance are still pending. The complete MOD CENTER source tree also needs a verified inventory before history import. Therefore, do not flatten or relocate the three repositories yet.
