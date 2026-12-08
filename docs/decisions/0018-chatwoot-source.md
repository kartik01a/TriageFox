# 0018 — Chatwoot: token connection, web-held hook secret, v4.11+, one account = one inbox

- **Status:** Accepted
- **Date:** 2026-12-06

## Context
Chatwoot is the second source after Crisp ([plan](../plans/2026-12-06-chatwoot-source.md)). Unlike Crisp it has no marketplace or OAuth, signs webhooks only since v4.11, uses a separate secret per webhook, and one account can hold many inboxes.

## Decision
- **Connection by access token**, recommending a dedicated "TriageFox" agent user in Chatwoot. The token is sealed on arrival and opened only by the worker. TriageFox creates and deletes its own webhook through the API.
- **Hook secret encrypted with `HOOK_SECRETS_KEY`**, a key held by the web app (to verify hooks) and the worker (to store the secret at connect) and used for nothing else, so the webhook route can verify signatures without the worker's private key. Accepted because a hook is only a signal: the conversation is always re-read with the sealed token.
- **Chatwoot v4.11 or newer** (signed webhooks). Unsigned hooks are refused.
- **One Chatwoot account = one connected inbox** for plan limits; the customer chooses which Chatwoot inboxes to watch (default all).

## Alternatives considered
- **The connecting admin's own token as the default:** no extra seat, but breaks when that person leaves and carries their full permissions.
- **Verify every hook in the worker over RPC:** keeps "web never decrypts anything", but adds a round trip and load on every message for little gain.
- **Accept older Chatwoot with a secret URL:** a URL leaks more easily than a signing secret.
- **Count each Chatwoot inbox separately:** closer to usage, but a confusing setup.

## Consequences
- A new web-only env var `HOOK_SECRETS_KEY` (in `setup.sh`, `keys:generate`, the env examples and compose).
- On paid Chatwoot Cloud plans the recommended user takes a seat; the setup guide says so.
- Chatwoot Cloud gives access tokens only on paid plans (found in the live test, 2026-12-09), so free Cloud accounts cannot connect. Self-hosted Chatwoot has tokens on every install. The public guides and the connect page say so.
- Customer-supplied Chatwoot addresses go through the SSRF guard; self-host may allow private addresses.
