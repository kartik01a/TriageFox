# 0021 — A follow-up on an older ticket creates it in tools connected since

- **Status:** Accepted
- **Date:** 2026-12-30
- **Changes:** follow-up handling from Phase 6 ([architecture.md](../architecture.md) "As built in Phase 6", [edge-cases.md](../edge-cases.md))

## Context
Found in the first production test of GitHub and Slack. A customer reported a bug that already had a ticket from 8 Dec. The AI correctly marked it as a duplicate. But that ticket existed only in Trello, Jira and Linear, which the owner had since turned off. GitHub and Slack, connected that day, had never received it. The follow-up waited for a ticket that would never come, and after about 10 minutes it was logged as skipped. To the owner, the report seemed to vanish.

## Decision
- When a follow-up (a duplicate report, new details, or "possibly resolved in chat") reaches an enabled tool that has **no ticket at all** for that issue, TriageFox first creates the ticket there through the normal `ticket.deliver` job. The follow-up then waits for that ticket and is added to it as usual.
- This applies only to issues that are still open (`issues.status = 'active'`, as for every follow-up). A tool's minimum priority still applies: a ticket below it is skipped, and so is the follow-up.
- It never creates a second ticket. The delivery job id and the unique `destination_tickets` row already prevent that. A ticket that was skipped, failed or deleted has a row, so it is not created again.

## Alternatives considered
- **Skip at once and log it** (the old behaviour, minus the wait): simpler, but the customer's report still reaches none of the enabled tools.
- **Copy all open issues to a tool when it is connected:** floods a new channel or repo with old tickets nobody asked for.

## Consequences
- An older ticket can appear in a newly connected tool weeks after it was first made, with "Reported by 2 customers" in its footer and the new report as its first comment.
- `update.ts` queues the delivery itself. No schema change.
