# Plan: GitHub Issues as a destination, and Slack / Discord alerts

Status: **draft** 2026-12-20, waiting for the owner's decisions below. Built together and deployed together (the owner's call); tawk.to comes after.

## Why these next

- **GitHub Issues** is the next destination on the [roadmap](../roadmap.md#integrations-roadmap). Many small software teams, and most open-source projects, track bugs in GitHub rather than Jira. It is free to build and test, and it matches the audience TriageFox is promoted to (developers, self-hosters, Hacker News).
- **Slack and Discord alerts** were planned "after the first extra source", and Chatwoot shipped on 2026-12-09. They tell a team about an urgent ticket the moment it is created, instead of waiting for someone to look at the board.

## Part 1: GitHub Issues

### What GitHub's API means for us (checked 2026-12-20; items marked *spike* are confirmed against a real account before building)

| Topic | GitHub | Our handling |
|---|---|---|
| Auth | A **GitHub App**, installed on an account or organisation for chosen repositories. The app signs a short JWT with its private key and exchanges it for an **installation token** (1 hour). No user refresh tokens to keep alive | The worker holds the app's private key and mints installation tokens on demand (cached in memory until shortly before expiry). Nothing per-customer to seal except the installation id |
| Install proof | After install GitHub redirects to our setup URL with `installation_id`. GitHub's docs warn this value **can be forged**; the fix is to also get a user token and check the installation belongs to that user | Turn on "Request user authorization during installation". The callback exchanges the user code (worker), lists `GET /user/installations`, and accepts the `installation_id` only if it is in that list. Plus our usual signed `state` |
| Permissions | Issues: read and write; Metadata: read. Nothing else (no code, no webhooks) | Exactly these. The app has no webhook subscription |
| Issues | `POST /repos/{owner}/{repo}/issues` (title, markdown body, labels) | Fields map directly; created by **triagefox[bot]** |
| Priority and type | No native priority field. Labels are free-form; new repos start with `bug`, `enhancement`, `question` | Type → `bug` / `enhancement` (created if missing); priority → labels `P5 critical` … `P1 trivial`, coloured like our Trello labels; both editable per [ADR 0013](../decisions/0013-customer-label-mapping.md) |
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
4. **Web:** Connect GitHub button → GitHub's install page; `/api/connections/github/setup` callback; repository picker; label settings; Connections summary; setup checklist.
5. **Public pages:** `crisp-to-github` and `chatwoot-to-github` guides (from the shared guide content), landing "Works with" (GitHub Issues moves out of "Coming soon"), footer, security, subprocessors, privacy.
6. **Docs:** `docs/integrations/github.md`, providers setup (register the GitHub App), self-hosting variables, roadmap, ADR.
7. **Env:** `GITHUB_APP_ID`, `GITHUB_APP_SLUG` (public, web and worker), `GITHUB_APP_PRIVATE_KEY`, `GITHUB_APP_CLIENT_ID`, `GITHUB_APP_CLIENT_SECRET` (worker only), in `.env.example`, `env.ts`, `deploy/.env.example` and the right compose lists.

## Part 2: Slack and Discord alerts

A new kind of connection: **alerts**. They don't create tickets; they post a short message after a ticket is created. They never block delivery, and they don't count as a destination.

| | Slack | Discord |
|---|---|---|
| Connect | "Add to Slack" (OAuth with only the `incoming-webhook` scope). Slack shows the customer a channel picker and returns a webhook URL for that channel | Paste a channel webhook URL (Discord: Server Settings → Integrations → Webhooks → Copy URL). No Discord app needed |
| What we keep | The webhook URL, **sealed** (it is a secret: anyone with it can post) | Same |
| Address check | Only `https://hooks.slack.com/services/…` | Only `https://discord.com/api/webhooks/…` (and `discordapp.com`) |
| Removed by the customer | Slack answers 404 / `no_service` → connection `revoked`, owner told once | Discord answers 404 → same |

### What gets built

1. **`packages/connectors/src/alerts.ts`:** message formatting for both (Slack blocks, Discord embed), send, error mapping, the strict URL check.
2. **Pipeline:** an `alert.send` job queued after a successful delivery (and, if chosen, when an item lands in the Review queue). Best effort, retried a few times, deduplicated per ticket and channel so a retry never posts twice.
3. **Worker RPC:** `slack.complete` (exchange the code, seal the URL), `alerts.save` (seal a Discord URL), `alerts.test` (send "TriageFox is connected" so the customer sees it work).
4. **Web:** an Alerts card on the Connections page: Add to Slack, Add Discord webhook, minimum priority, Send test message, Remove.
5. **Env:** `SLACK_CLIENT_ID` (public), `SLACK_CLIENT_SECRET` (worker only). Discord needs nothing.
6. **Docs and public pages:** `docs/integrations/alerts.md`, the features list on the landing page, security and privacy pages (Slack and Discord receive the ticket title and links).

## Decisions (owner)

1. **How GitHub is connected.**
   - *GitHub App (recommended):* issues come from "triagefox[bot]", the customer picks exactly which repositories we can touch, and it keeps working if the person who connected leaves. No tokens to keep alive.
   - *OAuth App:* acts as the person who connected, can reach every repository they can, and breaks when they leave.
2. **Public repositories.** Issues in a public repo are visible to the whole internet, and the ticket is written from a customer's private chat.
   - *Allowed, with a warning (recommended):* when the chosen repo is public, the customer must tick "I understand these issues are public". In a public repo we never include the customer's name, the conversation link or file links, whatever the automation settings say.
   - *Private repositories only:* simplest and safest, but rules out open-source projects, a natural audience.
3. **Screenshots** (GitHub has no upload API).
   - *Mention them, don't copy them (recommended):* the issue says "The customer attached 2 screenshots" with a link to the conversation when the conversation-link setting is on (private repos only, per decision 2).
   - *Host the files ourselves:* needs file storage, costs money, and keeps customer files on our side, against "no transcripts stored". Not recommended.
4. **When an alert is sent.**
   - *New tickets at or above a minimum priority, default P4 (recommended),* adjustable per workspace. Optionally also "the AI wasn't sure, a ticket is waiting in Review" (off by default).
   - *Every new ticket:* noisy for busy teams.
5. **What an alert says.** *Recommended:* the ticket title, type, priority, "reported by N customers", and links to the ticket in each tool. The customer's name only if the workspace's "include customer names" switch is on. Never the chat text.
6. **Plans.** *Recommended:* GitHub Issues and alerts are on every plan, like the other tools, so no plan changes are needed. If you'd rather keep alerts for higher plans, that is a plan setting in the database (no code), and we'd add it now.

## Owner tasks (once built)

- **GitHub:** register a GitHub App (free) named TriageFox: Issues read/write, Metadata read, no webhook, "Request user authorization during installation" on, setup and callback URLs `https://triagefox.com/api/connections/github/setup` (plus the localhost one). Generate a private key. Put the values in `.env` and the server's `deploy/.env` (never in chat). A test repo, one private and one public.
- **Slack:** create a free Slack workspace for testing, create a Slack app with the `incoming-webhook` scope and the redirect URL; client id and secret into the env files.
- **Discord:** a free test server with one channel.
- After testing: list TriageFox in the GitHub Marketplace (free listing) and Slack's app directory (optional, reviewed).

## Tests

Unit (label and priority mapping, JWT and token cache expiry, URL checks for Slack and Discord, alert formatting, the public-repo rules), msw connector tests, pipeline scenarios reusing the Jira/Trello/Linear ones (create, follow-up, duplicate, closed match, deleted, moved repo, 401 → revoked, rate limit → retry), alert dedupe on retry, RPC output schemas never returning a token or webhook URL, e2e for the Connections page, a forged `installation_id` refused, real end-to-end runs against the test GitHub repos, Slack workspace and Discord server, and the `docs/security.md` §15 checklist for new providers.
