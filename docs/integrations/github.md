# GitHub Issues (destination)

Added 2026-12-20 ([plan](../plans/2026-12-20-github-slack-discord.md), [ADR 0020](../decisions/0020-github-slack-discord-destinations.md)). Code: `packages/connectors/src/github.ts`; worker branches in `apps/worker/src/pipeline/deliver.ts` and `update.ts`, helpers in `pipeline/shared.ts`; web routes under `apps/web/src/app/api/connections/github/`.

## Auth
- A **GitHub App**, not an OAuth App: the customer installs it on their account or organisation and picks the repositories. Issues and comments come from **`<slug>[bot]`** (`triagefox[bot]` in production), and nothing depends on the person who connected.
- Permissions: **Issues: read and write**, **Metadata: read**. No code, no pull requests, no webhook subscription.
- The worker signs a short **app JWT** (RS256, `iat` now − 60 s, `exp` + 9 min, `iss` = app id) with `GITHUB_APP_PRIVATE_KEY` and exchanges it for an **installation token** (1 hour) at `POST /app/installations/{id}/access_tokens`. Tokens are cached in memory until 5 minutes before they expire. Nothing per-customer is sealed: `connections.credentials_sealed` is null and the installation id sits in `metadata`.
- **Connect flow** (the installation id in GitHub's redirect can be forged, so it is never trusted alone):
  1. `/api/connections/github/start` (manager) creates a `pending` connection and sends the browser to `github.com/apps/<slug>/installations/new`.
  2. GitHub returns to the **setup URL** `/api/connections/github/setup?installation_id=…` (also after "Configure", thanks to "Redirect on update"). It keeps the id in the short-lived cookie `tf_github_installation`, sets the anti-forgery `tf_github_state`, and sends the browser to `github.com/login/oauth/authorize`.
  3. `/api/connections/github/callback` checks `state`, seals `{ code, installationId }` and calls RPC **`github.complete`**. The worker exchanges the code with the client secret, lists `GET /user/installations`, accepts the id **only if it is in that list**, then deletes the user token. It mints one installation token to prove the app can act, and saves `installationId`, `account`, `accountType`, `repositorySelection` and `botLogin`. A refused or forged id deletes the pending connection.
- "Request user authorization (OAuth) during installation" must stay **off**: when on, GitHub skips the setup URL.
- **Revoke:** the customer uninstalls or suspends the app in GitHub. Minting a token then answers 404 or 403, which we treat as revoked access (connection `revoked` through `updateConnection`, owners emailed once). Disconnect in TriageFox deletes only our row; the connection page links to GitHub's installation settings.

## API (REST `https://api.github.com`, version `2022-11-28`)
| Need | Call |
|---|---|
| Repository picker | `GET /installation/repositories` (paged) → owner, name, private, has_issues, archived |
| Labels | `GET /repos/{o}/{r}/labels` (paged), `POST /repos/{o}/{r}/labels` (422 "already exists" is fine) |
| Create | `POST /repos/{o}/{r}/issues` (title, body markdown, labels) → `number`, `html_url` |
| Follow-ups | `GET /repos/{o}/{r}/issues/{n}` (state, state_reason, labels), `POST …/issues/{n}/comments`, `PATCH …/issues/{n}` (labels, body) |
| Human-edit check | GraphQL `repository(owner, name) { issue(number) { lastEditedAt editor { login } } }` |

- External id: `owner/repo#number`; the key shown in TriageFox is `#number`.
- Errors (`classifyGitHub`): 429, or 403 with `x-ratelimit-remaining: 0` or "rate limit" in the body → `rate_limited`, waiting `Retry-After` or until `x-ratelimit-reset` (60 s if neither); other 401/403 → `auth`; 404/410 → `not_found`; 5xx → `unavailable`.
- A **transferred** issue answers with a redirect; `fetch` follows it and the new `owner/repo#number` (read from the final URL) is saved on `destination_tickets`.

## Mapping
- **Repository:** chosen on the connection page from the installation's repositories. Archived repositories and ones with issues turned off are refused.
- **Public repositories** (ADR 0020 decision 2): the customer must tick "I understand these issues are public". The body then always goes through `publicRepoSafe`: the `Source:` line (conversation link) is removed and "Reported by <name>" becomes "a customer", whatever the automation's privacy settings. Follow-up comments never name the customer.
- **Type label:** `bug` for bugs, `enhancement` for features and improvements, `UI/UX`, `performance`, `infra`, `security`, `data` for the rest (`GITHUB_TYPE_LABELS`), renamable on the connection page (ADR 0013, `defaults.typeLabels`). Created with a colour if the repository lacks it; matched case-insensitively.
- **Priority label:** `P5 Critical`, `P4 High`, `P3 Medium`, `P2 Low`, `P1 Lowest` (the same names as Trello), coloured red, orange, yellow, light blue, green; created if missing. A priority change swaps the label.
- **Due date:** GitHub has none. A line "Due date the customer asked for: …" goes in the description (only when the customer named one).
- **Files** (decision 3): GitHub has no API to attach files to an issue. The description says how many files the customer sent, with a link to the conversation in a private repository when the conversation link is on. We do not host the files.
- **Closed:** `state: closed` (completed or not planned). A duplicate report on a closed issue opens a new issue linking the old one, as for Jira and Trello. Deleted (404/410) → the ticket is `broken` and the follow-up reports the issue is gone.
- **Human edits:** before rewriting the description (the "Reported by N" line), the worker reads `lastEditedAt` and `editor`. If the last editor is not our bot, a person edited it: we comment and keep their text.
- Body length is capped at 60,000 characters (GitHub's limit is 65,536).

## Setup (operator)
See [setup/providers.md](../setup/providers.md#github-github-app-optional). `GITHUB_APP_SLUG` and `GITHUB_APP_CLIENT_ID` go to web and worker; `GITHUB_APP_ID`, `GITHUB_APP_CLIENT_SECRET` and `GITHUB_APP_PRIVATE_KEY` to the **worker only**. Without the slug and client id, GitHub is hidden in the app.

## Live test (2026-12-30)
Confirmed on triagefox.com with a private repo: install and sign-in, issue created by the app with type and priority labels (created when missing), the files note, and a follow-up comment.

## Still to confirm live
- A public repo (names and links removed).
- That an edit made by the app shows the bot as `editor` (the human-edit check relies on it).
- A transferred issue and an uninstall, end to end.
