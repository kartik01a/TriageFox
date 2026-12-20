# Setting up the provider apps

TriageFox talks to Crisp, Trello, Jira, Linear, GitHub and Slack through apps registered under your own developer accounts. The hosted version uses the project owner's apps; self-hosters register their own (same steps). Credentials go in `.env`: see `.env.example`, and never paste them into chat or commit them.

Running your own copy? The whole install is in [../self-hosting.md](../self-hosting.md); this page is the detail for each provider. `APP_URL` below is the public address of the web app (`http://localhost:3000` in development).

## Trello (Power-Up API key)
1. https://trello.com/power-ups/admin → create a Power-Up (any name) → **API key**: copy it to `TRELLO_API_KEY` (web **and** worker).
2. On the API key page, add `APP_URL` to **Allowed origins**. Trello only redirects back to approved origins.
3. Nothing else: each customer approves access through the *Connect Trello* button (`/api/connections/trello/start`) and the token comes back in the URL fragment to `APP_URL/app/connections/trello/callback`.

## Jira Cloud (Atlassian OAuth 2.0 / 3LO)
1. https://developer.atlassian.com/console/myapps → create an **OAuth 2.0 integration**.
2. **Permissions → Jira API → Configure**: add scopes `read:jira-work`, `write:jira-work`, `read:jira-user`. (`offline_access` is implicit.) Without this the consent screen fails with "app has requested Jira API scopes that have not been added".
3. **Authorization → OAuth 2.0 (3LO)**: callback URL **`APP_URL/api/connections/jira/callback`**. (You can keep other URLs registered.)
4. Copy the client id to `ATLASSIAN_CLIENT_ID` (web and worker) and the secret to `ATLASSIAN_CLIENT_SECRET` (**worker only**).
5. **Distribution**: while "Not shared" only your own Atlassian account can authorize. Before opening to customers, set distribution to **Sharing** (requires the app's privacy policy URL and vendor details).

## Linear (OAuth 2.0, optional)
1. In Linear: **Settings → API → OAuth applications → New**. Name **TriageFox**, the fox icon, redirect URI **`APP_URL/api/connections/linear/callback`** (plus `http://localhost:3000/api/connections/linear/callback` for development).
2. Copy the client id to `LINEAR_CLIENT_ID` (web and worker) and the secret to `LINEAR_CLIENT_SECRET` (**worker only**).
3. Customers connect as a Linear **workspace admin** (TriageFox installs as an app, ADR 0016). Details: [integrations/linear.md](../integrations/linear.md).

## GitHub (GitHub App, optional)
1. On GitHub: **Settings → Developer settings → GitHub Apps → New GitHub App** (under an organisation if the app should belong to one).
   - Name **TriageFox** (the name becomes the slug and the bot's name, `triagefox[bot]`), homepage `APP_URL`.
   - **Callback URL** `APP_URL/api/connections/github/callback`. Leave "Expire user authorization tokens" on. **"Request user authorization (OAuth) during installation" off** (when on, GitHub skips the setup URL).
   - **Setup URL** `APP_URL/api/connections/github/setup`, with **"Redirect on update"** on.
   - **Webhook: untick "Active"** (TriageFox needs no GitHub events).
   - Repository permissions: **Issues: Read and write**; Metadata: Read-only (GitHub adds it). Nothing else.
   - "Where can this GitHub App be installed?": **Any account**.
2. After creating: note the **App ID** and the **slug** (the last part of the app's public page address), copy the **Client ID**, generate a **client secret** and a **private key** (a `.pem` file).
3. `GITHUB_APP_SLUG` and `GITHUB_APP_CLIENT_ID` → web and worker. `GITHUB_APP_ID`, `GITHUB_APP_CLIENT_SECRET` and `GITHUB_APP_PRIVATE_KEY` → **worker only**. Put the key on one line with `base64 -i key.pem | tr -d '\n'` (a PEM with `\n` escapes also works), then delete the downloaded file once it is stored.
4. For development, register a second app (for example "TriageFox Dev") with the same settings and `http://localhost:3000` addresses, and use its values in your local `.env`.
5. Details: [integrations/github.md](../integrations/github.md). Later: a free GitHub Marketplace listing.

## Slack (Slack app, optional)
1. At **api.slack.com/apps → Create New App → From scratch**, name **TriageFox**, pick your own workspace (it only owns the app; customers install it in theirs).
2. **OAuth & Permissions:**
   - Redirect URL **`APP_URL/api/connections/slack/callback`**. Slack wants https, so for development use your ngrok address (and set `APP_URL` to it while testing Slack).
   - Bot token scopes: **`chat:write`, `channels:join`, `channels:read`, `groups:read`, `files:write`**. No user scopes.
   - Leave **token rotation off**.
3. **Basic Information → Display information:** the fox icon and a short description. **Manage Distribution → Activate public distribution** so other workspaces can install it (no Slack review needed for that; the Slack Marketplace listing is a separate, optional review).
4. Copy the **Client ID** to `SLACK_CLIENT_ID` (web and worker) and the **Client Secret** to `SLACK_CLIENT_SECRET` (**worker only**).
5. Details: [integrations/slack.md](../integrations/slack.md).

## Discord (nothing to register)
Each workspace pastes a channel webhook address; there is no app, bot or setting on the server. Details: [integrations/discord.md](../integrations/discord.md).

## Crisp (Marketplace plugin)
1. https://marketplace.crisp.chat → create a plugin (private while developing).
2. **Tokens**: create the token pair: `CRISP_PLUGIN_ID` = token *identifier*, `CRISP_PLUGIN_KEY` = key (**worker only**). `CRISP_PLUGIN_UUID` = the plugin's own id shown at the top of the plugin page (a UUID).
3. **Development**: add your test website under *trusted workspaces* ("Install Plugin on Workspace"). Until a website has the plugin installed, every API call returns `not_subscribed`.
4. **Settings page and widget (this is how users link their website).** Set the plugin's settings form URL to `APP_URL/crisp/link` (Crisp opens it at install). In the plugin's Widgets settings, also add an **iFrame widget** with this definition and place it where your operators will see it (e.g. the sidebar or conversation panel):
   ```json
   { "version": "1.0", "url": "APP_URL/crisp/link" }
   ```
   Crisp appends `website_id`, `token` and `locale` to that URL. The page verifies the token against Crisp's API through the worker. The owner pastes the one-time code from TriageFox (*Connect Crisp*) into its **Connection code** box, and the website is linked in place ([ADR 0019](../decisions/0019-crisp-link-code.md)).
   *Status: our side is implemented and tested end to end with the real Crisp API (token fetched from Crisp, page opened with it). Placing the widget in Marketplace is a manual step; confirm the exact Marketplace labels when you do it and correct this guide.*
   *Before the plugin is activated:* Crisp only shows the widget for an **activated** plugin, and activation needs a production token (Crisp's review). For local testing, run `pnpm --filter @triagefox/worker dev:crisp-link` (uses `CRISP_WEBSITE_ID` and the development token). It prints the exact settings page address Crisp would open; get a code from *Connect Crisp* in TriageFox and paste it there. The address works like a password: don't share it. Development only.
5. **Hooks**: set the **Development Web Hook** URL to `<public URL>/api/webhooks/crisp` (locally your ngrok static domain; change any older `/crisp` URL) and put the signing secret Crisp shows in `CRISP_HOOK_SECRET` (web app). Subscribe to `message:send`, `message:received` and `session:set_state`.
6. **Production**: "Ask a production token" and publish for review before customers can install (launch task). For the hosted version everything to fill in is in [crisp-marketplace.md](crisp-marketplace.md).

## Chatwoot (nothing to register)
Chatwoot has no app store or OAuth app to create. Each workspace connects its own Chatwoot with the address, account number and an Administrator's access token (*Connections → Connect Chatwoot*); TriageFox creates and removes its webhook itself ([ADR 0018](../decisions/0018-chatwoot-source.md)).
- The only server setting is `HOOK_SECRETS_KEY` (web and worker), which encrypts each connection's webhook signing secret. `pnpm keys:generate` and `deploy/setup.sh` generate it. Without it Chatwoot stays hidden.
- Chatwoot must be v4.11 or newer (signed webhooks). Chatwoot Cloud gives access tokens only on paid plans.
- To test without a paid plan, run Chatwoot yourself (Docker, `chatwoot/chatwoot`) and expose it over https (e.g. ngrok); a hosted TriageFox refuses private and plain-http addresses.

## Dodo Payments (hosted version only)
1. https://app.dodopayments.com → start in **test mode**. Developer → API Keys: create a key → `DODO_API_KEY`. Keep `DODO_ENV=test`; switch to `live` (with the live key and webhook secret) only at launch.
2. Developer → Webhooks: add the endpoint **`APP_URL/api/webhooks/billing`**, subscribe to the subscription and payment events, copy the signing secret → `DODO_WEBHOOK_SECRET` (it starts with `whsec_`).
3. Products: create one **subscription** product per plan, per interval and per currency (monthly and yearly, in USD and, for India, INR at a fixed price). Copy each product id (`pdt_…`).
4. In `/admin/plans`, enter the ids on the plan (`providerPriceIds`: `{ "dodo": { "USD": { "monthly": "pdt_…", "yearly": "pdt_…" }, "INR": { … } } }`), then make the plan public.
5. Customer portal: allow cancelling and updating the payment method.
6. Test once with Dodo's test cards: buy a plan, check *Billing* turns to Active, cancel in the portal, check it shows the end date.
7. Admins: set `PLATFORM_ADMIN_EMAILS` and turn on two-factor for that account. Alerts: `ALERT_EMAIL` and an optional Slack incoming webhook in `SLACK_ALERTS_WEBHOOK_URL`. Own support identity: `CRISP_IDENTITY_SECRET` from the TriageFox Support website's settings.

## Google sign-in (optional)
1. https://console.cloud.google.com → create a project → *APIs & Services* → *OAuth consent screen* (External; app name TriageFox; your email).
2. *Credentials* → *Create credentials* → *OAuth client ID* → type **Web application**.
3. Authorised redirect URI: **`APP_URL/api/auth/callback/google`** (for local testing `http://localhost:3000/api/auth/callback/google`).
4. Copy the client id and secret into `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET` and restart. The "Continue with Google" button then appears on sign-in and sign-up; without both values it stays hidden.
Google vouches for the email address, so these users skip the confirmation email. The same sign-up rules apply (closed sign-ups, invitation-only self-host).

## OpenAI
Customers bring their own key under *AI key*; for the platform's own AI set `OPENAI_API_KEY` where the worker reads it (Phase 4). Models are configured with `AI_MODEL_DEFAULT`, `AI_MODEL_ESCALATION`, `AI_MODEL_EMBEDDING`.

### Creating the Dodo products with a script (instead of by hand)
With `DODO_API_KEY` and `DODO_ENV=test` in `.env` and the plans seeded (`pnpm db:seed`):
`pnpm db:dodo-products` shows what it would create (dry run); `pnpm db:dodo-products -- --apply` creates the subscription products (3 main plans × monthly/yearly × USD/INR), skips ones that already exist by name, saves the ids to `docs/private/dodo-products.test.json` and links them to the plans. Add `--all` for the own-key plans and `--publish` to make plans public. Live mode needs `--allow-live`.
