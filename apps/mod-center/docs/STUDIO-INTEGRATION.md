# BOB LOST STUDIO integration

Status: implementation branch only. No production deployment or production database migration has been performed.

## Identity and credential

- A user must authenticate to MOD CENTER and pass the existing `authorizeUser` checks before issuing an integration.
- One Studio credential is stored per MOD CENTER user in the existing `app_user_connections` vault under connector id `bob-lost-studio`.
- The credential is encrypted with the existing `APP_USER_CONNECTION_KEY_SECRET` AES-GCM vault helper.
- The credential contains the user UUID, a random nonce and an HMAC-SHA256 signature. The signing key is derived with a distinct purpose string from the existing vault secret.
- Studio stores the credential only in its existing encrypted `studio_connections.secret_ciphertext` field. The Studio browser receives it only during the explicit popup hand-off and immediately posts it to the Studio server; it is not written to localStorage.
- Re-authorizing rotates the single credential for that user. It expires after 180 days.
- The user can revoke it from either product. Revocation deletes the vault record, invalidating all requests immediately.
- The popup handshake allowlists both the production Studio origin and the dedicated staging origin; each popup must still present its exact origin and one-time nonce.
- Twitch and YouTube platform OAuth can also be started from Studio through the dedicated `/conexoes?studioPlatforms=1` popup. The user can authorize each platform and return to Studio without opening the full MOD CENTER dashboard.

## Explicit pairing flow

1. The authenticated Studio owner opens MOD CENTER's `/conexoes` page in a popup with a one-time nonce and the exact Studio origin.
2. If MOD CENTER authentication is required, the protected route stores only the validated same-origin return path in sessionStorage for 15 minutes and resumes the pairing page after Google login.
3. MOD CENTER checks the opener, exact Studio origin and nonce before issuing the credential.
4. MOD CENTER sends the one-time credential with `postMessage` using the exact target origin.
5. Studio checks `event.origin`, the popup window source, nonce, token format and all required scopes, then sends the credential to its authenticated server endpoint for AES-GCM encryption and acknowledges receipt.
6. If the browser severs `window.opener` during OAuth or popup navigation, MOD CENTER shows a one-time manual-copy fallback for pasting into Studio. The token is not recoverable from the connection list.
7. Studio never sends the credential to its own frontend storage or to third-party browser scripts.

## Scopes

- `channels:read` and `channels:manage`
- `chat:read`, `chat:send` and `chat:moderate`
- `live:read`
- `workspace:read`
- `preferences:manage`
- `profile:manage`
- `credentials:read`

The current consent UI describes these capabilities before the user authorizes the integration. The popup flow waits for an acknowledgement from the exact opener; if the browser severs the opener, it shows the token once for manual copy into Studio.

## Server routes

All routes require the Studio bearer credential and resolve the user UUID from the signed token. Every channel lookup and mutation is scoped to that user.

- `GET /api/studio/workspace` and `GET /api/studio/credentials`
- `GET /api/studio/channels`
- `POST /api/studio/channels/add`, `/update`, `/reorder` and `/remove`
- `GET /api/studio/preferences` and `POST /api/studio/preferences`
- `GET /api/studio/profile` and `POST /api/studio/profile`
- `GET /api/studio/chat/messages?channelId=...&limit=...`
- `GET /api/studio/chat/poll?channelId=...&pageToken=...` (YouTube polling and persistence)
- `POST /api/studio/chat/ingest` (Twitch IRC batch ingestion)
- `POST /api/studio/chat/send`
- `POST /api/studio/chat/delete`
- `GET /api/studio/live?channelId=...`
- `POST /api/studio/revoke`

## Shared chat model

Studio's Twitch IRC receiver and YouTube poller persist messages into MOD CENTER's existing `chat_messages` table. MOD CENTER and Studio therefore consume the same tenant-scoped message history. Sending and moderation are performed server-side through the existing Twitch connector and YouTube token vault. The Studio UI does not create a second chat database.

## Preview boundary

The MOD CENTER live player is reused for the actual broadcast preview. Studio's own scene-composition preview remains separate and authoritative for scene editing/output.

The Studio legacy secret-reveal route is restricted to CLIPS credentials and refuses MOD CENTER integration secrets. Server-side chat actions enforce per-user rate limits. Revocation validates the signed token against the currently stored credential and remains available after expiry.

## Validation still required

- Run the branch CI test/build and review all route/type-generation output.
- Test the popup pairing on Android Chrome and verify the opener handshake survives the Google login redirect.
- Test Twitch anonymous IRC ingestion, YouTube polling quota behavior, sending, deletion and revocation with real connected channels.
- Verify MOD CENTER UI and Studio mobile layout on device.
- Production release requires a separate review and explicit approval.
