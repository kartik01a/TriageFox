# Plan: GitHub Issues, Slack and Discord as destinations

Status: **accepted** 2026-12-20. The owner chose the recommended option for every decision below ([ADR 0020](../decisions/0020-github-slack-discord-destinations.md)). All three are built together and deployed together; tawk.to comes after.

## Why these next

- **GitHub Issues** is the next destination on the [roadmap](../roadmap.md#integrations-roadmap). Many small software teams, and most open-source projects, track bugs in GitHub rather than Jira. It is free to build and test, and it matches the audience TriageFox is promoted to (developers, self-hosters, Hacker News).
- **Slack and Discord** were first planned as alerts. The owner's point changed that: a solo developer or a tiny team often has no tracker at all and lives in Slack or Discord. For them the channel *is* the backlog. So Slack and Discord are **full destinations**: each ticket is posted as a message with the same content as a Jira ticket. For teams that also use Jira or Trello, the same message works as the alert, with links to the ticket there. One feature covers both needs.

## Part 1: GitHub Issues

### What GitHub's API means for us (checked 2026-12-20; items marked *spike* are confirmed against a real account before building)

| Topic | GitHub | Our handling |
|---|---|---|
| Auth | A **GitHub App**, installed on an account or organisation for chosen repositories. The app signs a short JWT with its private key and exchanges it for an **installation token** (1 hour). No user refresh tokens to keep alive | The worker holds the app's private key and mints installation tokens on demand (cached in memory until shortly before expiry). Nothing per-customer to seal except the installation id |
| Install proof | After install GitHub redirects to our setup URL with `installation_id`. GitHub's docs warn this value **can be forged** | The setup URL keeps the id in a short-lived cookie and sends the customer through GitHub's normal sign-in (`/login/oauth/authorize` with our signed `state`, always honoured there). The worker exchanges the code, lists `GET /user/installations`, accepts the id only if it is in that list, then deletes the user token. "Request user authorization during installation" stays **off**, because it would skip the setup URL |
| Permissions | Issues: read and write; Metadata: read. Nothing else (no code, no webhooks) | Exactly these. The app has no webhook subscription |
| Issues | `POST /repos/{owner}/{repo}/issues` (title, markdown body, labels) | Fields map directly; created by **triagefox[bot]** |
| Priority and type | No native priority field. Labels are free-form; new repos start with `bug`, `enhancement`, `question` | Type → `bug` / `enhancement` (created if missing); priority → labels `P5 Critical` … `P1 Lowest` (the Trello names), coloured like our Trello labels; both editable per [ADR 0013](../decisions/0013-customer-label-mapping.md) |
| Due date | No field | In the body only ("Customer asked for: Friday 12 Dec"), same chrono-node rule |
| Files | **No API to upload attachments to an issue.** The web UI's upload needs a browser session | See decision 3 |
| Comments | `POST /repos/{o}/{r}/issues/{n}/comments` | Follow-ups and duplicates, as elsewhere |
| Human edit | GraphQL `Issue.lastEditedAt` and `editor` (an Actor: user or bot) | If the last editor isn't our bot, a person edited the description: comment instead of rewriting (*spike*: confirm bot edits show the bot as editor) |
| Closed / deleted / moved | `state: closed` with `state_reason` (`completed`, `not_planned`); deleted → 404/410; transferred → 301 | Same rules as Jira: closed match → new ticket linking the old one; deleted → `broken`; follow the redirect and save the new location |
| Rate limits | 5,000 requests an hour per installation (more for big orgs); secondary limits on bursts of creates | Map 403/429 with `retry-after` or `x-ratelimit-reset` to our `rate_limited` error |
| Revoke | The customer uninstalls the app in GitHub; our calls then get 401/404 on the installation | Turns the connection `revoked` through `updateConnection` (owner told once). Disconnect in TriageFox only deletes our row; GitHub shows them where to uninstall |

### What gets built

1. **`packages/connectors/src/github.ts`:** app JWT, installation token cache, repo list, label setup, create issue, comment, update body, issue state, human-edit check; error mapping (401 → revoked, 404/410 → broken, 403/429 rate limit → retry). msw tests with recorded payloads.
2. **Database:** `github` provider and a `{ kind: "github", owner, repo, labels… }` destination config. A migration only if a constraint needs it.
3. **Worker:** RPC `github.complete` (verify the user owns the installation, save it), `github.listRepos`, `github.repoSetup` (labels, whether the repo is public); the GitHub branches in `deliver.ts` and `update.ts`.
4. **Web:** Connect GitHub button → GitHub's install page → `/api/connections/github/setup` (keeps the installation id, sends the customer to sign in) → `/api/connections/github/callback`; repository picker; label settings; Connections summary; setup checklist.
5. **Public pages:** `crisp-to-github` and `chatwoot-to-github` guides (from the shared guide content), landing "Works with" (GitHub Issues moves out of "Coming soon"), footer, security, subprocessors, privacy.
6. **Docs:** `docs/integrations/github.md`, providers setup (register the GitHub App), self-hosting variables, roadmap, ADR.
7. **Env:** `GITHUB_APP_ID`, `GITHUB_APP_SLUG` (public, web and worker), `GITHUB_APP_PRIVATE_KEY`, `GITHUB_APP_CLIENT_ID`, `GITHUB_APP_CLIENT_SECRET` (worker only), in `.env.example`, `env.ts`, `deploy/.env.example` and the right compose lists.

## Part 2: Slack and Discord destinations

### How a ticket looks in a channel

Every ticket goes to every connected tool, as today. In Slack and Discord:

| Event | Jira / Trello | Slack / Discord |
|---|---|---|
| New ticket | A new issue or card | A new message: title, type, priority, due date, the description (summary, steps to reproduce, expected and actual), the screenshots attached, and links to the same ticket in any other connected tool |
| Follow-up from the customer | A comment | A reply in the ticket's thread (Discord text channels: a new message linking to the original, see below) |
| Same bug from another customer | "Reported by N customers" | The original message is edited to show "Reported by N customers", plus a reply in the thread |
| Closed | Closed match → new ticket linking the old one | Messages can't be closed, so a Slack or Discord ticket always counts as open |
| Human edit check | Changelog / actions | Not needed: only TriageFox can edit its own messages |

**Priority filter (per destination):** each Slack or Discord destination has a minimum priority. The default is **every ticket** (right for the solo developer). A team that also uses Jira can raise it, e.g. "P4 and above", so the channel only hears about urgent things. The filter applies to new tickets; follow-ups and "Reported by" updates go wherever the ticket went.

Duplicates are found from our own `issues` table (`findDuplicateCandidates`), so they work the same whatever the destination.

### Slack (checked 2026-12-20)

| Topic | Slack | Our handling |
|---|---|---|
| Auth | "Add to Slack": OAuth v2, a **bot token** (doesn't expire unless the app turns on token rotation, which we don't) | Worker exchanges the code; the bot token is **sealed** like other credentials. Revoked on disconnect (`auth.revoke`) |
| Scopes | `chat:write`, `channels:join`, `files:write`, `channels:read`, `groups:read` | Exactly these. No reading of messages. *As built:* `channels:join` replaced `chat:write.public`, because sharing files into a channel needs the bot to be a member; TriageFox joins the chosen public channel when it is saved |
| Channel | Public channels: the bot joins them. **Private channels need the bot invited** (`/invite @TriageFox`) | Our channel picker lists public channels and private ones the bot is in, with a hint to invite it for others |
| Message | `chat.postMessage` with blocks; returns the message `ts`. Replies: `thread_ts`. Edits: `chat.update` | We save `channel` + `ts` as the external id |
| Files | `files.getUploadURLExternal` → upload → `files.completeUploadExternal` into the thread | Same `safeDownload` path; size limit per Slack |
| Removed | `invalid_auth`, `account_inactive`, `token_revoked` → revoked; `channel_not_found`, `not_in_channel`, `is_archived` → broken | Through `updateConnection` (owner told once) |
| Rate limits | `chat.postMessage` about 1 message a second per channel; 429 with `Retry-After` | Our `rate_limited` error |

### Discord (checked 2026-12-20)

The customer pastes a **channel webhook URL** (Server Settings → Integrations → Webhooks → New Webhook → Copy URL). No Discord app or bot. The URL is a secret (anyone with it can post), so it is **sealed**, and only URLs on `discord.com/api/webhooks/` (or `discordapp.com`) are accepted.

| Channel type | New ticket | Follow-ups and duplicates |
|---|---|---|
| **Forum channel** (recommended in our guide) | A new forum **post** named after the ticket (`thread_name`), type and priority in the title, e.g. `[P4 · Bug] Checkout button does nothing on Safari` | Replies inside that post (`thread_id`); "Reported by N" by editing the first message |
| **Text channel** | A message with the full ticket (sent with `?wait=true` to get its id) | Webhooks can't open threads in text channels, so a follow-up is a new message "Update on: …" with a link to the original; "Reported by N" by editing the original |

- Files are sent with the message (multipart), within Discord's upload limit; larger files are listed by name.
- Forum tags would need the channel's tag ids, which a webhook can't read, so type and priority go in the title instead.
- When connecting, the customer says whether it is a forum or text channel, and **Send test message** proves it (a forum webhook refuses a message without a post name, so a wrong choice shows at once). *Spike:* confirm whether forum channels need a "Community" server, and say so in the guide.
- Removed webhook → 404 → revoked; 429 → `rate_limited` with `retry_after`.

### What gets built

1. **`packages/connectors/src/slack.ts`** and **`discord.ts`:** OAuth exchange and revoke (Slack), channel list (Slack), the strict Discord URL check, post / reply / edit / upload, ticket formatting (Slack blocks, Discord embeds, both from the shared ticket body), error mapping. msw tests with recorded payloads.
2. **Database:** `slack` and `discord` providers; destination configs `{ kind: "slack", channelId, minPriority }` and `{ kind: "discord", channelType: "forum" | "text", minPriority }`. External ids hold channel + message ids.
3. **Pipeline:** the Slack and Discord branches in `deliver.ts` and `update.ts`, and the minimum-priority filter in delivery (a skipped destination is recorded in the activity log, not treated as a failure).
4. **Worker RPC:** `slack.complete`, `slack.listChannels`, `discord.save` (seal the URL), `destination.test` (send "TriageFox is connected").
5. **Web:** Connect Slack and Connect Discord on the Connections page, the channel picker / channel-type choice, the minimum-priority setting, Send test message, setup checklist.
6. **Public pages:** guides for Crisp and Chatwoot to GitHub, Slack and Discord; landing "Works with" and features, footer, security, subprocessors and privacy pages.
7. **Docs:** `docs/integrations/slack.md`, `discord.md`, providers setup, self-hosting, roadmap, `architecture.md` "As built".
8. **Env:** `SLACK_CLIENT_ID` (public), `SLACK_CLIENT_SECRET` (worker only). Discord needs nothing.

## Decisions (owner, 2026-12-20: all as recommended)

1. **GitHub connects as a GitHub App.** Issues come from "triagefox[bot]", the customer picks which repositories we can touch, and it keeps working if the person who connected leaves. (Not an OAuth App acting as a person.)
2. **Public repositories are allowed, with a warning.** The customer must tick "I understand these issues are public". In a public repo we never include the customer's name, the conversation link or file links, whatever the automation settings say.
3. **Screenshots in GitHub are mentioned, not copied** (GitHub has no upload API): "The customer attached 2 screenshots", with the conversation link when that setting is on and the repo is private. We don't host files ourselves.
4. **Slack and Discord are full destinations, not alerts** (the owner's call, see "Why these next").
5. **Discord supports both forum and text channels**; the guide recommends forum channels.
6. **Each Slack or Discord destination has a minimum priority, default "every ticket".**
7. **Screenshots are attached in Slack and Discord**, as in Trello and Jira: they land in the customer's own workspace.
8. **Every plan includes GitHub, Slack and Discord**, like the other tools. No plan changes.

## Owner tasks (once built)

- **GitHub:** register a GitHub App (free) named TriageFox: Issues read/write, Metadata read, no webhook, setup URL `https://triagefox.com/api/connections/github/setup` with "Redirect on update" on, callback URL `https://triagefox.com/api/connections/github/callback`, "Request user authorization during installation" **off**. A second app, "TriageFox Dev", for localhost. Generate a private key. Values go in `.env` and the server's `deploy/.env` (never in chat). A test account with one private and one public repo.
- **Slack:** a free test workspace; a Slack app with the scopes above and the redirect URLs; client id and secret in the env files.
- **Discord:** a free test server with one forum channel and one text channel, a webhook on each.
- After testing: list TriageFox in the GitHub Marketplace (free listing) and, optionally, Slack's app directory (reviewed).

## Tests

Unit (GitHub label and priority mapping, JWT and token-cache expiry, the public-repo rules, the Discord URL check, Slack and Discord formatting, the minimum-priority filter), msw connector tests, pipeline scenarios reusing the Jira/Trello/Linear ones (create, follow-up, duplicate, closed match for GitHub, deleted or moved, 401 → revoked, rate limit → retry), RPC output schemas never returning a token or webhook URL, a forged GitHub `installation_id` refused, e2e for the Connections page, real end-to-end runs against the test GitHub repos, Slack workspace and Discord server, and the `docs/security.md` §15 checklist for new providers.
