# Deployment roots and runtime boundaries

This file records the current deployment contracts. It is documentation for the staged monorepo only; it does not change any live service configuration.

| Product module | Source path in staged tree | Current deployment owner | Current runtime/config contract | Cutover status |
|---|---|---|---|---|
| Studio | `apps/studio/` (legacy deploy copy remains at repository root) | Render service `bob-lost-studio` | Node; `npm install`; `npm start`; health `/health`; current root blueprint is `render.yaml` | Keep existing root deployment unchanged until separately approved |
| MOD CENTER | `apps/mod-center/` | Lovable Cloud / Supabase project configured in module | Bun install; `bun run build`; TanStack Start/Nitro; Supabase config at `apps/mod-center/supabase/config.toml` | No Render service migration planned or configured |
| CLIPS API | `services/clips-api/` | Render service `bob-lost-clip` | Node 20+; `npm install --include=dev && npm run build`; `npm start`; health `/health`; module blueprint at `services/clips-api/render.yaml` | Existing Render service remains independently deployed |

## Important path rules

1. The root `render.yaml` currently describes only `bob-lost-studio`. Do not point that service at `apps/studio/` until a separate path-root validation and owner-approved cutover.
2. `apps/studio/render.yaml` is a staged copy of the Studio blueprint, not an instruction to create a second Render service.
3. `services/clips-api/render.yaml` describes the CLIPS service contract. If a future combined Blueprint is used, its service must set `rootDir: services/clips-api` or equivalent explicit working-directory paths. Do not add it to the active root Blueprint without approval.
4. MOD CENTER remains on its current Lovable/Supabase deployment. Its `project_id` and RLS/auth configuration must not be casually rewritten as part of repository movement.
5. The three modules intentionally retain independent package managers, build commands, runtime environments, secrets and data stores. No root dependency hoisting or shared environment file is introduced.

## Required pre-cutover checks

- Build each module from the exact intended deployment root.
- Verify all referenced assets, migrations, generated files and relative paths resolve from that root.
- Verify health checks and external callback/redirect URLs.
- Verify Render environment-variable names against the service dashboard without copying secret values into the repository.
- Verify Lovable/Supabase project linkage, OAuth redirects, RLS and deployed Edge Functions.
- Exercise rollback to the current service deployments before any root change.

No deployment, service-root change, new service creation, OAuth redirect update or database migration is authorized by this document.
