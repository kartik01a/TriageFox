# Plan: Chatwoot as the second source

Status: **accepted** 2026-12-06. The owner chose the recommended option for all four decisions ([ADR 0018](../decisions/0018-chatwoot-source.md)).

## Why Chatwoot next

Next source on the [integrations roadmap](../roadmap.md#integrations-roadmap): open source, free to run and test, popular with the self-hosting audience TriageFox already speaks to, and no AI chat-to-ticket tool exists for it. A new source brings a new group of customers to all three destinations (Jira, Trello, Linear), where a fourth destination would not. Chatwoot inboxes also cover WhatsApp, Facebook, Instagram, Telegram, email and website chat, so one connector reaches all of them.

Doing the second source on a free, local tool is also the safest way to make the pipeline source-neutral before Intercom.

## What Chatwoot's API means for us (checked 2026-12-06 in Chatwoot's source, v4.20)

| Topic | Chatwoot | Our handling |
|---|---|---|
| Auth | No OAuth. Each user has an access token (`api_access_token` header), carrying that user's permissions | The owner pastes a token; sealed on arrival like Trello's; only the worker opens it |
| Webhooks | Account webhooks created by API (`POST /api/v1/accounts/{id}/webhooks`), events include `message_created`, `conversation_status_changed`; 10 s timeout | The worker creates our webhook at connect time, pointing to `/api/webhooks/chatwoot/<connectionId>`; deletes it on disconnect |
| Signing | Since **v4.11 (Feb 2026)**: per-webhook secret (returned by the API), `X-Chatwoot-Signature: sha256=HMAC_SHA256(secret, "<ts>.<body>")`, `X-Chatwoot-Timestamp` (seconds), `X-Chatwoot-Delivery` | Verify signature and a 5-minute window; dedupe on the delivery id; unsigned hooks refused |
| Hosting | Chatwoot Cloud (`app.chatwoot.com`) or self-hosted at any address | Customer-supplied base URL, so every call goes through the SSRF guard |

Still to confirm in the spike: message paging and role fields, `display_id` vs `id` in API paths, where attachments are served from (instance or S3/GCS redirect), rate limits.

## What gets built

0. **Spike.** Chatwoot locally in Docker; record payloads (customer message, agent reply, private note, activity, file, voice note, status changes) as fixtures; answer the open questions in `docs/integrations/chatwoot.md`.
1. **Groundwork, no visible change.** A neutral conversation shape and a `ChatSource` interface (fetch conversation, list recent, trusted file hosts, link to the chat). Crisp becomes its first implementation. The worker picks the source from the thread's automation's connection. The inbox limit counts every source provider. All existing tests pass unchanged, plus a live Crisp check.
2. **Connector** `packages/connectors/src/chatwoot.ts`: client (profile/account, inboxes, conversation + paged messages, recent conversations, create/delete webhook), error mapping (401 revoked, 404 gone, 429 retry-after), signature check and hook parsing (ids only). Tests from recorded payloads.
3. **Intake.** Webhook route with a narrow `SECURITY DEFINER` lookup by connection id (ids only); ingest through `scheduleEvaluation`; reconcile for missed hooks. Migration: `chatwoot` provider, unique Chatwoot account per install.
4. **Worker.** RPC `chatwoot.connect` (verify token, create webhook, seal token, store hook secret), `chatwoot.inboxes`; `connection.check` and disconnect; evaluate / triage / files / voice through `ChatSource`; ticket "Source:" link to the Chatwoot conversation.
5. **Web.** Connect form (address, account id, token, help text), inbox picker, Connections card, setup checklist, dry-run. Reconnect replaces the token on the same connection (deleting a source connection deletes its automation). *As built:* no automation source picker: a workspace runs one automation, and its threads and tickets belong to that source, so switching sources in place would read old conversations from the wrong tool. When a second chat source is connected, the Automation page says which one is read and suggests a separate workspace. Several automations per workspace is a follow-up.
6. **Public pages and docs.** `/integrations/chatwoot-to-{jira,trello,linear}`, landing, footer, pricing, security, subprocessors; providers setup, self-hosting, roadmap.
7. **Live test** on a free Chatwoot Cloud account (owner), then deploy.

## Decisions (owner)

1. **Token:** recommend a dedicated "TriageFox" agent user in Chatwoot (survives staff leaving; uses one seat on paid Chatwoot Cloud). An admin's own token also works.
2. **Hook secret:** encrypted with a separate key the web app holds (`HOOK_SECRETS_KEY`, used for nothing else). A hook is only a signal; the conversation is always re-read with the sealed, worker-only token.
3. **Minimum version:** Chatwoot v4.11 or newer (signed webhooks). Older installs see "please upgrade".
4. **Plan limits:** one connected Chatwoot account counts as one connected inbox (like one Crisp website); the customer chooses which Chatwoot inboxes to watch (default all).

## Security notes

- Token sealed under `{orgId, connectionId, "connection.credentials"}`; RPC outputs never include it or the hook secret.
- SSRF: hosted mode refuses private and internal Chatwoot addresses; self-host can allow them with `CHATWOOT_ALLOW_PRIVATE=true` (a Chatwoot on the same network is normal there).
- Hooks and threads store ids only; no transcripts; our own support inbox stays Crisp.
- One Chatwoot account (base URL + account id) can belong to one workspace only.

## Owner tasks

- Stage 7: create a free Chatwoot Cloud account, add a "TriageFox" agent user, and run the live tests.
- Deploy: set `HOOK_SECRETS_KEY` on the server (generated by `setup.sh` / `keys:generate`).

## Tests

Unit (signature, parsing per event, normalisation, error mapping, inbox filter, address checks); pipeline scenarios reused from Crisp against a fake Chatwoot source (create, follow-up, duplicate, closed match, deleted conversation, 401, 429, files, voice); database (migration, definer function returns ids only, unique account); RPC output schemas; e2e for the connect form and Connections page; the full existing suite plus a live Crisp chat after stage 1; the live Chatwoot test.
