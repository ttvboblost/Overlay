<!-- LOVABLE:BEGIN -->
> [!IMPORTANT]
> This project is connected to [Lovable](https://lovable.dev). Avoid rewriting
> published git history — force pushing, or rebasing/amending/squashing commits
> that are already pushed — as it rewrites history on Lovable's side and the
> user will likely lose their project history.
>
> Commits you push to the connected branch sync back to Lovable and show up in
> the editor, so keep the branch in a working state.

## What Lovable manages

Rules outside this block are the project's own. Change the pieces below in
Lovable, not by hand. With the [Lovable MCP](https://mcp.lovable.dev)
connected, `send_message` asks Lovable to do it; otherwise ask the user to
use the editor.

- **Database.** Do not add or edit `supabase/migrations/` or `drizzle/`.
  Ask Lovable to change the schema.
- **Generated files.** Do not edit a file whose header says it is automatically
  generated.
- **AI gateway.** Keep model calls on Lovable's gateway, and keep
  `LOVABLE_API_KEY` out of browser code.
- **Connectors.** Lovable provides native connectors. `list_connectors` shows
  which are enabled; `add_connector` only returns the dashboard link. When a
  connector is enabled, calls go through the connector gateway and need
  `LOVABLE_API_KEY`. When Lovable does not provide one, users can bring their
  own key and store it in Secrets.
- **Secrets.** Lovable manages them. Do not put secret values in the repo.
<!-- LOVABLE:END -->

## Application rules
- Keep the public home as a non-sensitive dashboard shell; retrieve app data only after authenticated backend authorization, so a URL never grants access.
- Store the allowlist in a service-role-only table and roles separately; every data function must revalidate the current user and authorization.
- Manage provider secrets through native secure configuration, not an invented app-to-platform secret management API, because project secrets have no supported runtime write interface.
- Use the native per-user connector for Twitch and independent custom OAuth for YouTube; all provider calls run after server authorization, because each user must control their own account.
- Keep YouTube tokens encrypted in the private oauth-vault bucket with no browser policies; validate and consume signed OAuth state before exchanging codes to prevent replay and credential exposure.
- Persist Twitch history from the authenticated user's live IRC transport and YouTube history from server API reads; never seed messages or connection rows.
- External read-only chat API lives at /api/public/external/chat/messages, keyed by the EXTERNAL_CHAT_API_KEY secret (x-api-key) and locked to the owner's fixed channels in external-chat.server.ts, because it is exposed outside sign-in.
