# Chatwoot (source)

Status: **in progress** ([plan](../plans/2026-12-06-chatwoot-source.md), [ADR 0018](../decisions/0018-chatwoot-source.md)).

Chatwoot is an open-source support inbox (Cloud at `app.chatwoot.com`, or self-hosted). One Chatwoot **account** holds many **inboxes** (website chat, WhatsApp, email, Facebook, Instagram, Telegram, API). TriageFox connects one account per connection and watches the inboxes the customer picks.

## Spike findings (2026-12-06, Chatwoot v4.20.3 in Docker)

Payloads recorded in `packages/connectors/src/__fixtures__/chatwoot/` (addresses replaced with `chatwoot.example.com`, tokens blanked).

### Auth and roles
- Every API call sends the user's access token in the `api_access_token` header (Profile → Access token).
- `GET /api/v1/profile` returns the user, their accounts and role per account.
- **Creating a webhook needs the Administrator role.** An agent gets `401 {"error":"You are not authorized to do this action"}`, the same status as a bad token. So a `401` is classified by calling `/api/v1/profile`: profile fails → token revoked; profile works → missing permission (`invalid`, not revoked).
- An agent only sees inboxes they are a member of; an administrator sees all. The recommended "TriageFox" user is therefore an **Administrator** (needed to create the webhook anyway).

### Webhooks
- `POST /api/v1/accounts/{account}/webhooks` with `{ webhook: { name, url, subscriptions: ["message_created", "conversation_status_changed"] } }` returns `payload.webhook` with `id` and a 24-character `secret`. `DELETE /api/v1/accounts/{account}/webhooks/{id}` removes it.
- Each delivery has `X-Chatwoot-Delivery` (UUID, stable per delivery), `X-Chatwoot-Timestamp` (Unix **seconds**) and `X-Chatwoot-Signature: sha256=<hex HMAC-SHA256(secret, "<timestamp>.<raw body>")>` (verified against real deliveries). Signing exists since v4.11.
- Chatwoot's own SSRF guard refuses private addresses unless the Chatwoot server sets `SAFE_FETCH_ALLOW_PRIVATE_NETWORK=true`. A self-hosted Chatwoot that must reach a TriageFox on the same private network needs that setting.
- Timeout 10 s by default.

### Payloads
- `message_created`:
  - `message_type`: `"incoming"` (customer), `"outgoing"` (agent), `"activity"` (system), `"template"`. `private: true` marks an internal note.
  - Also `content`, `attachments[]`, `inbox.id`, `account.id`, `conversation.id`.
  - The body **includes the message text**: we read only ids and flags from it and store nothing else.
- `conversation_status_changed`: top-level `id` (the conversation), `status` (`open`, `resolved`, `pending`, `snoozed`), `inbox_id`, `account.id`, `timestamp`.
- **The conversation `id` in payloads and API paths is the per-account number** (`display_id` in Chatwoot's database), not the global id. Verified with diverging ids: the hook said `2`, `GET …/conversations/2` worked, the global id `5` returned 404.

### Reading a conversation
- `GET /api/v1/accounts/{a}/conversations/{c}/messages` returns `{ meta, payload }`: the **latest 20** messages, oldest first. `?before=<oldest message id>` returns the previous page; an empty page ends.
  - In this API `message_type` is a number: 0 customer, 1 agent, 2 activity, 3 template.
  - `created_at` is in seconds. `sender.type` is `contact` or `user`.
- `GET /api/v1/accounts/{a}/conversations?status=all&sort_by=last_activity_at_desc&page=N` returns `data.payload` with `id`, `status`, `last_activity_at` (seconds) and `inbox_id`, for reconcile.
- Missing conversation → `404 {"error":"Resource could not be found"}`.

### Files
- `attachments[].data_url` is a public, signed Active Storage address on the Chatwoot host (`/rails/active_storage/blobs/redirect/…`). Fetching it needs **no token** and answers `302` to the storage. That is the Chatwoot host itself with local disk, or the configured S3/GCS bucket. Fields include `file_type` (`image`, `audio`, `video`, `file`), `extension` and `file_size`.
- So file downloads start only from the connection's own Chatwoot host, through `safeDownload`. Redirects are followed under the same SSRF rules. Chatwoot Cloud's storage host is to be confirmed in the live test.

### Limits
- No rate-limit headers on a self-hosted install. Chatwoot Cloud limits are to be confirmed in the live test; a `429` maps to retry-after.

## How TriageFox uses it (as built)
- Connect: the owner enters the Chatwoot address, account id and an access token (sealed on arrival). The worker checks the token and role, lists inboxes, creates the webhook, and stores the hook secret encrypted with `HOOK_SECRETS_KEY` (ADR 0018).
- Hooks are signals only: verify signature and timestamp, dedupe on `X-Chatwoot-Delivery`, ignore unwatched inboxes, schedule an evaluation; the worker re-reads the conversation with the token.
- Each connection keeps `{ baseUrl, accountId, accountName, webhookId, hookSecret, inboxIds }` in `metadata`; the token is sealed in `credentials_sealed` (worker only). One Chatwoot account links to one TriageFox workspace (unique index on address + account id, migration 0015).
- Webhook route: `POST /api/webhooks/chatwoot/<connectionId>`. The route finds the connection through `chatwoot_hook_routes` (SECURITY DEFINER, ids only), opens the hook secret with `HOOK_SECRETS_KEY` and checks the signature and a 5-minute timestamp window before reading the body. An unknown connection gets a plain 200.
- The worker reads conversations through the `ChatSource` interface (`apps/worker/src/pipeline/sources.ts`), so evaluation, triage, files, voice messages and follow-ups are the same code as for Crisp. Files are downloaded only from the connection's own Chatwoot host through `safeDownload`.
- Reconcile: every few minutes the worker lists recently active conversations in watched inboxes (`chatwoot_reconcile_targets`) and schedules any a dropped hook missed.
- Reconnect replaces the token on the same connection and swaps the webhook. Disconnect deletes the webhook in Chatwoot, then our row.
- A workspace runs one automation, so a workspace reads either Crisp or Chatwoot. Use a second workspace for a second chat tool.

## Live test (2026-12-09, production triagefox.com)
- **Chatwoot Cloud's free plan has no API access tokens** ("API access tokens are available on paid plans"), so it cannot connect. Cloud sign-up also refuses free email providers such as Gmail.
- Tested instead with self-hosted Chatwoot v4.20.3 reachable over public https (an ngrok address), connected from the live site with an Administrator's token: the connection turned active, TriageFox created its webhook (`message_created`, `conversation_status_changed`), a two-message customer chat arrived as a signed hook, and about 3 minutes later the AI's ticket was delivered to Trello. Jira and Linear delivery is the same code already tested live with Crisp.
- Still unconfirmed (needs a paid Cloud account): Chatwoot Cloud's file storage host (files may come from a different host than `app.chatwoot.com`, which `safeDownload` would refuse) and Cloud's rate limits.
