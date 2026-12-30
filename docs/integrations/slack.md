# Slack (destination)

Added 2026-12-20 ([plan](../plans/2026-12-20-github-slack-discord.md), [ADR 0020](../decisions/0020-github-slack-discord-destinations.md)). Code: `packages/connectors/src/slack.ts`; worker `apps/worker/src/pipeline/chat.ts` and the Slack branches in `deliver.ts` / `update.ts`; web `/api/connections/slack/{start,callback}`, `channel-settings.tsx`.

## Auth
- "Add to Slack" (OAuth v2) at `slack.com/oauth/v2/authorize` with our single-use `state` (cookie `tf_slack_state`). The callback seals the one-time code; RPC **`slack.complete`** exchanges it at `oauth.v2.access` with the client secret (worker only) and keeps only a **bot token** (`xoxb-…`, sealed). Bot tokens do not expire; the app must **not** turn on token rotation.
- Bot scopes: **`chat:write`, `channels:join`, `channels:read`, `groups:read`, `files:write`**. No `*:history`: TriageFox cannot read messages.
  - Changed from the plan's `chat:write.public` to `channels:join`: sharing a file into a channel needs the bot to be a member, so TriageFox joins the chosen public channel when it is saved (`slack.useChannel`). Private channels need `/invite @TriageFox` first; the picker only lists private channels the bot is in.
- Disconnect calls `auth.revoke` (best effort) and deletes our copy. Removing the app in Slack makes calls answer `token_revoked` / `invalid_auth` → connection `revoked`, owners emailed once.
- Metadata: `teamId`, `teamName`, `botUserId`. Defaults: `channelId`, `channelName`, `isPrivate`, `minPriority`.

## API (`https://slack.com/api/<method>`)
| Need | Method |
|---|---|
| Check | `auth.test` |
| Picker | `conversations.list` (`public_channel,private_channel`, not archived, paged) |
| Join | `conversations.join` (public channels only) |
| Ticket | `chat.postMessage` → `channel`, `ts`; `chat.getPermalink` for the link we store |
| Follow-up | `chat.postMessage` with `thread_ts` |
| Redraw | `chat.update` (priority, "Reported by N", links to the other tools) |
| Files | `files.getUploadURLExternal` → POST the bytes to the returned `files.slack.com` address (any other host is refused) → `files.completeUploadExternal` with `channel_id` and `thread_ts` |

- Slack answers HTTP 200 with `{ ok: false, error }`. `classifySlack`: `invalid_auth`, `not_authed`, `account_inactive`, `token_revoked`, `token_expired`, `missing_scope`… → auth; `channel_not_found`, `not_in_channel`, `is_archived`, `message_not_found` → gone; `ratelimited` / HTTP 429 → retry after `Retry-After`; `internal_error`, `fatal_error`, 5xx → retry; anything else → invalid.
- External id: `<channel>/<ts>`.

## Message
- `text` (notification and fallback): `[P4 High · Bug] <title>`.
- Blocks: a `header` (title, 150 characters), a `context` line (coloured dot, priority, type, due date), a **`markdown` block** with the ticket body (standard Markdown, cut at 10,000 characters; Slack's limit is 12,000), and a `context` line "Also in Jira TF-7 · GitHub #5" when the same issue exists in other tools (https links only).
- Mentions are neutralised: `<!channel>`, `<!here>`, `<@U…>`, `<#C…>` get a zero-width space so AI-written or customer text can never ping anyone.
- A tracker ticket that is created after the Slack message is added to its links by redrawing the message (`addLinkToChatMessages`).

## Behaviour
- **Minimum priority** per destination (`minPriority`, default 1 = every ticket). A lower ticket gets `destination_tickets.status = 'skipped'` and the activity log says why; follow-ups never go to a skipped ticket.
- **Follow-ups and duplicates:** a reply in the thread, new files uploaded into the thread, then the original message is redrawn. Messages cannot be closed, so a duplicate is always added to the thread (never a regression ticket), and there is no human-edit check (only the bot can edit its message).
- A file too large or refused by `safeDownload` is listed as a link in the thread (delivery) or left out (follow-up).

## Setup (operator)
See [setup/providers.md](../setup/providers.md#slack-slack-app-optional). `SLACK_CLIENT_ID` → web and worker; `SLACK_CLIENT_SECRET` → **worker only**. Without the client id, Slack is hidden.

## Live test (2026-12-30)
Confirmed on triagefox.com: the `markdown` block renders headings, lists and bold in the desktop app; the screenshot uploads into the thread of a channel the bot joined; a follow-up is a thread reply; "Also in" links the GitHub issue.

## Still to confirm live
- The mobile app's rendering, a private channel after `/invite`, and the minimum-priority skip.
