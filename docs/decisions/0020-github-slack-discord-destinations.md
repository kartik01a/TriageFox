# 0020 — GitHub Issues, Slack and Discord as destinations

- **Status:** Accepted
- **Date:** 2026-12-20
- **Plan:** [2026-12-20-github-slack-discord.md](../plans/2026-12-20-github-slack-discord.md)

## Context
GitHub Issues is the next destination on the roadmap. Slack and Discord were planned as *alerts* (a short message when an urgent ticket is created). The owner pointed out that many solo developers and tiny teams have no tracker at all: they live in Slack or Discord, and for them the channel is the backlog. GitHub's API also has two constraints that shape the design: the `installation_id` it sends after an app install can be forged, and there is no API to upload files to an issue.

## Decision
- **GitHub connects as a GitHub App** (Issues read/write, Metadata read, no webhooks). Issues are created by `triagefox[bot]`; the customer chooses the repositories. The worker holds the app's private key and mints one-hour installation tokens. After the install the customer signs in to GitHub once (standard OAuth with our `state`); the worker accepts the `installation_id` only if it appears in that user's installations, then deletes the user token.
- **Public repositories are allowed after an explicit "these issues are public" confirmation.** In a public repo, issues never include the customer's name, the conversation link or file links, whatever the automation settings say.
- **GitHub screenshots are mentioned, not copied** ("The customer attached 2 screenshots", with the conversation link only in private repos when that setting is on). We do not host customer files.
- **Slack and Discord are full destinations, not alerts.** Each ticket is a message with the same content as a Jira ticket, screenshots attached; follow-ups go in its thread; "Reported by N" edits the original message. Messages are never "closed". When other tools are connected, the message links to the ticket there, so the same feature serves as the alert.
- **Slack:** "Add to Slack" with a bot token (`chat:write`, `chat:write.public`, `files:write`, `channels:read`, `groups:read`), sealed like other credentials. Private channels need the bot invited.
- **Discord:** a pasted channel webhook URL, sealed, accepted only on `discord.com/api/webhooks/` (or `discordapp.com`). Forum channels (each ticket a post, recommended) and text channels (follow-ups as new messages linking to the original) are both supported.
- **Minimum priority per Slack or Discord destination**, default every ticket.
- All three are on every plan; no plan changes.

## Alternatives considered
- **Slack and Discord as alerts only:** leaves out the people with no tracker, the reason the owner wanted them. The alert need is covered anyway by the links in each message and the priority filter.
- **Slack incoming webhooks:** simplest, but can't reply in threads, edit messages or upload files.
- **A Discord bot:** could open threads in text channels and read forum tags, but needs a bot token held by us for every server and more setup for the customer. A webhook is enough.
- **GitHub OAuth App:** acts as the person who connected, reaches every repo they can, and breaks when they leave.
- **Private GitHub repos only:** safest, but rules out open-source projects.
- **Hosting screenshots ourselves for GitHub:** costs money and keeps customer files on our side, against "no transcripts stored".

## Consequences
- New secrets: the GitHub App private key and client secret, and the Slack client secret (worker only); the per-customer Slack bot token and Discord webhook URL are sealed.
- A destination can now be skipped by its priority filter; the activity log records that, and it isn't a failure.
- Self-hosters register their own GitHub App and Slack app (documented in the self-hosting guide); Discord needs nothing.
