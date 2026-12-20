# Discord (destination)

Added 2026-12-20 ([plan](../plans/2026-12-20-github-slack-discord.md), [ADR 0020](../decisions/0020-github-slack-discord-destinations.md)). Code: `packages/connectors/src/discord.ts`; worker `apps/worker/src/pipeline/chat.ts` and the Discord branches in `deliver.ts` / `update.ts`; web `/api/connections/discord`, `/app/connections/discord`.

## Connecting
- No Discord app or bot. The customer creates a **channel webhook** (channel settings → Integrations → Webhooks → New Webhook → Copy Webhook URL) and pastes it with the channel type (**forum** or **text**).
- The address is the secret (anyone with it can post), so it is **sealed** under the connection binding like a token and never shown again. Only `https://discord.com/api/webhooks/<id>/<token>` is accepted (also `discordapp.com`, `ptb.`/`canary.` and `/api/v10/`, all rewritten to the canonical `discord.com` form) by `parseDiscordWebhookUrl`, in the web route and again in the worker, so the worker can never be pointed at another host.
- RPC **`discord.connect`** reads the webhook (`GET` → server and channel ids, name) and posts a **test message**. A forum refuses a message without a post name (Discord code 220001) and a text channel refuses one with it, so a wrong channel type fails at once with a plain message. A refused or unknown webhook deletes the pending connection.
- Metadata: `guildId`, `channelId`, `webhookName`, `channelType`. Defaults: `channelType`, `minPriority`. The channel type cannot be changed later (connect again instead).
- Disconnect deletes our copy only; the webhook belongs to the customer's server. Deleting the webhook in Discord makes calls answer 404 with code 10015 → connection `revoked`, owners emailed once.

## Messages
- Every call uses `?wait=true` (so the message id comes back) and `allowed_mentions: { parse: [] }`: no ticket can ever ping `@everyone`, roles or users.
- **Forum channel:** a new post whose name is `[P4 High · Bug] <title>` (100 characters; webhooks cannot set forum tags without their ids). Follow-ups, files and duplicates go inside the post (`thread_id`). External id `<post id>/<first message id>`.
- **Text channel:** one message with the ticket; follow-ups are new messages titled "Update on: <title>" that link to the original (webhooks cannot open threads in text channels).
- The ticket is one embed: title (text channels), the Markdown body (4,000 characters), a colour per priority, and fields for priority, type, due date and "Also in" links to the other tools.
- Files: one per message (keeps each under Discord's upload limit), sent as multipart; oversize files are posted as links.
- "Reported by N", a priority change or a new tracker link redraws the first message (`PATCH /messages/<id>`, with `thread_id` in a forum).

## Errors (`classifyDiscord`)
429 → retry after `retry_after`; code 10015 (unknown webhook), 401, 403 → auth (revoked); 404, 10003 (unknown channel), 10008 (unknown message) → gone; 220001 / 220003 (forum vs text) → invalid; 5xx → retry.

## Still to confirm live
- Whether forum channels need a Community server, and that webhooks can be created on forum channels from the channel settings.
- Multipart uploads into a forum post.
