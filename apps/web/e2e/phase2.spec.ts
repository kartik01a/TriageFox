import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, type Page, test } from "@playwright/test";
import { CrispPluginClient, refreshJiraTokens } from "@triagefox/connectors";
import { keyringFromEnv, openSecret, type PrivateKeyring, sealSecret } from "@triagefox/crypto";
import { and, eq, schema } from "@triagefox/db";
import {
  closeOwnerDb,
  crispWebsiteInRealUse,
  ownerDb,
  REAL_USE_REASON,
  removeTestCrispLinks,
} from "./db";
import { BASE, inviteMember, newUser, signUp, signUpWithWorkspace } from "./helpers";

const env = process.env;
const repoRoot = join(import.meta.dirname, "..", "..", "..");
const jiraTokenFile = join(repoRoot, "spikes", ".tokens.json");

// Live checks use your real accounts when their credentials exist, and are skipped otherwise (e.g. in CI).
const hasCrisp = !!(
  env.CRISP_PLUGIN_ID &&
  env.CRISP_PLUGIN_KEY &&
  env.CRISP_PLUGIN_UUID &&
  env.CRISP_WEBSITE_ID
);
const hasTrello = !!(env.TRELLO_API_KEY && env.TRELLO_TOKEN);
const hasJira = !!(
  env.ATLASSIAN_CLIENT_ID &&
  env.ATLASSIAN_CLIENT_SECRET &&
  env.JIRA_PROJECT_KEY &&
  existsSync(jiraTokenFile)
);
const hasOpenAi = !!env.OPENAI_API_KEY;
const privateKeyring = (): PrivateKeyring =>
  keyringFromEnv({
    CRYPTO_PUBLIC_KEYS: env.CRYPTO_PUBLIC_KEYS ?? "{}",
    CRYPTO_CURRENT_VERSION: Number(env.CRYPTO_CURRENT_VERSION),
    CRYPTO_PRIVATE_KEYS: env.CRYPTO_PRIVATE_KEYS,
  }) as PrivateKeyring;

test.describe.configure({ mode: "serial" });
// The live Crisp test frames our local server from a stand-in https://app.crisp.chat page. Chrome
// blocks a public page from framing localhost (local network access), which never applies in production.
test.use({
  launchOptions: {
    args: [
      "--disable-features=PrivateNetworkAccessSendPreflights,PrivateNetworkAccessRespectPreflightResults,BlockInsecurePrivateNetworkRequests,PrivateNetworkAccessForNavigations,PrivateNetworkAccessForIframes,LocalNetworkAccessChecks",
    ],
  },
});

const owner = newUser("Owner");
const wsName = `Acme ${Date.now()}`;
let page: Page;
let orgId: string;

async function connectionsFor(
  org: string,
  provider?: "crisp" | "trello" | "jira" | "github" | "slack" | "discord",
) {
  const rows = await ownerDb()
    .select()
    .from(schema.connections)
    .where(eq(schema.connections.orgId, org));
  return provider ? rows.filter((r) => r.provider === provider) : rows;
}

test.beforeAll(async ({ browser }) => {
  page = await (await browser.newContext()).newPage();
  await signUpWithWorkspace(page, owner, wsName);
  const [org] = await ownerDb()
    .select()
    .from(schema.organization)
    .where(eq(schema.organization.name, wsName));
  if (!org) throw new Error("workspace not found");
  orgId = org.id;
  // a previous interrupted run must not leave the Crisp website linked (test workspaces only)
  if (hasCrisp) await removeTestCrispLinks();
});

test.afterAll(async () => {
  await closeOwnerDb();
});

test("connections page shows each provider, empty at first", async () => {
  await page.goto("/app/connections");
  for (const name of ["Crisp", "Trello", "Jira Cloud"]) {
    await expect(page.getByRole("heading", { name: new RegExp(name) })).toBeVisible();
  }
  // Linear is listed only on servers that configured it (LINEAR_CLIENT_ID).
  const linear = !!process.env.LINEAR_CLIENT_ID;
  await expect(page.getByRole("heading", { name: /^Linear/ })).toHaveCount(linear ? 1 : 0);
  // Chatwoot likewise needs HOOK_SECRETS_KEY.
  const chatwoot = !!process.env.HOOK_SECRETS_KEY;
  await expect(page.getByRole("heading", { name: /^Chatwoot/ })).toHaveCount(chatwoot ? 1 : 0);
  // GitHub likewise needs its app's slug and client id (ADR 0020).
  const github = !!(process.env.GITHUB_APP_SLUG && process.env.GITHUB_APP_CLIENT_ID);
  await expect(page.getByRole("heading", { name: /^GitHub Issues/ })).toHaveCount(github ? 1 : 0);
  // Slack needs its app's client id; Discord needs nothing (a pasted channel webhook).
  const slack = !!process.env.SLACK_CLIENT_ID;
  await expect(page.getByRole("heading", { name: /^Slack/ })).toHaveCount(slack ? 1 : 0);
  await expect(page.getByRole("heading", { name: /^Discord/ })).toHaveCount(1);
  await expect(page.getByText("Not connected yet.")).toHaveCount(
    4 + (linear ? 1 : 0) + (chatwoot ? 1 : 0) + (github ? 1 : 0) + (slack ? 1 : 0),
  );
  await expect(page.getByRole("link", { name: "AI key" })).toBeVisible();
});

test("the Crisp page rejects forged tokens and is the only page Crisp may frame", async () => {
  const forged = await page.request.get(
    `/crisp/link?website_id=${crypto.randomUUID()}&token=forged-token-value`,
  );
  expect(await forged.text()).not.toContain("Connection code");
  expect(forged.headers()["content-security-policy"]).toContain(
    "frame-ancestors https://app.crisp.chat https://beta.app.crisp.chat https://marketplace.crisp.chat",
  );
  const home = await page.request.get("/");
  expect(home.headers()["content-security-policy"]).toContain("frame-ancestors 'none'");

  // The code form needs a real Crisp token; a forged one links nothing and answers in the same frame.
  const bad = await page.request.post("/crisp/link/connect", {
    form: { website_id: crypto.randomUUID(), token: "forged", code: "TF-AAAA-BBBB" },
    maxRedirects: 0,
  });
  expect(bad.status()).toBe(303);
  expect(bad.headers().location).toMatch(/\/crisp\/link\?.*result=(invalid|error)/);
  expect(bad.headers()["content-security-policy"]).toContain(
    "frame-ancestors https://app.crisp.chat",
  );
  const junk = await page.request.post("/crisp/link/connect", {
    form: { website_id: "not-a-website", token: "x", code: "x" },
    maxRedirects: 0,
  });
  expect(junk.status()).toBe(400);
});

test("Connect Crisp shows a one-time code; only its hash is stored", async () => {
  await page.goto("/app/connections");
  await page.getByRole("button", { name: "Connect Crisp" }).click();
  const code = (await page.getByTestId("crisp-link-code").textContent()) ?? "";
  expect(code).toMatch(/^TF-[A-Z2-9]{4}-[A-Z2-9]{4}$/);
  await expect(page.getByText("Waiting for Crisp…", { exact: false })).toBeVisible();
  const rows = await ownerDb()
    .select()
    .from(schema.crispLinkCodes)
    .where(eq(schema.crispLinkCodes.orgId, orgId));
  expect(rows).toHaveLength(1);
  expect(JSON.stringify(rows)).not.toContain(code.slice(3, 7));
});

test("Jira connect: a forged OAuth state is rejected and a failed exchange leaves nothing behind", async () => {
  test.skip(!env.ATLASSIAN_CLIENT_ID, "Jira is not configured");
  // Step 1 (what the Connect button does): our server issues a state cookie and redirects to Atlassian.
  const start = await page.request.get("/api/connections/jira/start", { maxRedirects: 0 });
  expect(start.status()).toBe(307);
  const authorize = new URL(start.headers().location ?? "");
  expect(authorize.origin).toBe("https://auth.atlassian.com");
  const state = authorize.searchParams.get("state") ?? "";
  expect(state.length).toBeGreaterThan(20);
  expect(authorize.searchParams.get("scope")).toBe(
    "read:jira-work write:jira-work read:jira-user offline_access",
  );
  expect(authorize.searchParams.get("redirect_uri")).toBe(`${BASE}/api/connections/jira/callback`);

  // Step 2: Atlassian sends the browser back. A state that doesn't match what we issued is refused.
  await page.goto("/api/connections/jira/callback?code=fake-code-1234567&state=FORGED-STATE");
  await expect(page).toHaveURL(/error=jira_state/);
  await expect(page.getByText("expired or was invalid")).toBeVisible();

  // The state is single-use: replaying the right value after a failed attempt no longer works.
  await page.goto(`/api/connections/jira/callback?code=fake-code-1234567&state=${state}`);
  await expect(page).toHaveURL(/error=jira_state/);

  // Correct state but a code Atlassian doesn't know: the worker's exchange fails, nothing is left behind.
  const again = await page.request.get("/api/connections/jira/start", { maxRedirects: 0 });
  const goodState = new URL(again.headers().location ?? "").searchParams.get("state") ?? "";
  await page.goto(`/api/connections/jira/callback?code=fake-code-1234567&state=${goodState}`);
  await expect(page).toHaveURL(/error=jira_failed/);
  expect(await connectionsFor(orgId, "jira")).toHaveLength(0);
});

test("GitHub connect: install, then sign in; a forged state or installation leaves nothing behind", async () => {
  test.skip(!(env.GITHUB_APP_SLUG && env.GITHUB_APP_CLIENT_ID), "GitHub is not configured");
  // Step 1: the Connect button goes to GitHub's install page for our app.
  const start = await page.request.get("/api/connections/github/start", { maxRedirects: 0 });
  expect(start.status()).toBe(307);
  expect(start.headers().location).toBe(
    `https://github.com/apps/${env.GITHUB_APP_SLUG}/installations/new`,
  );

  // Step 2: GitHub sends the installer back with an installation id; junk is refused outright.
  await page.goto("/api/connections/github/setup?installation_id=abc");
  await expect(page).toHaveURL(/error=github_failed/);
  const setup = await page.request.get("/api/connections/github/setup?installation_id=12345", {
    maxRedirects: 0,
  });
  expect(setup.status()).toBe(307);
  const authorize = new URL(setup.headers().location ?? "");
  expect(authorize.origin + authorize.pathname).toBe("https://github.com/login/oauth/authorize");
  expect(authorize.searchParams.get("redirect_uri")).toBe(
    `${BASE}/api/connections/github/callback`,
  );
  const state = authorize.searchParams.get("state") ?? "";
  expect(state.length).toBeGreaterThan(20);

  // Step 3: a state we didn't issue is refused, and the state is single-use.
  await page.goto("/api/connections/github/callback?code=fake-code-1234567&state=FORGED-STATE");
  await expect(page).toHaveURL(/error=github_state/);
  await page.goto(`/api/connections/github/callback?code=fake-code-1234567&state=${state}`);
  await expect(page).toHaveURL(/error=github_state/);

  // Right state, but a code GitHub doesn't know: the worker can't prove the installation is this
  // person's, so nothing is kept.
  const again = await page.request.get("/api/connections/github/setup?installation_id=12345", {
    maxRedirects: 0,
  });
  const goodState = new URL(again.headers().location ?? "").searchParams.get("state") ?? "";
  await page.goto(`/api/connections/github/callback?code=fake-code-1234567&state=${goodState}`);
  await expect(page).toHaveURL(/error=github_failed/);
  expect(await connectionsFor(orgId, "github")).toHaveLength(0);
});

test("Slack connect: a forged or reused state is refused and nothing is kept", async () => {
  test.skip(!env.SLACK_CLIENT_ID, "Slack is not configured");
  const start = await page.request.get("/api/connections/slack/start", { maxRedirects: 0 });
  expect(start.status()).toBe(307);
  const authorize = new URL(start.headers().location ?? "");
  expect(authorize.origin + authorize.pathname).toBe("https://slack.com/oauth/v2/authorize");
  expect(authorize.searchParams.get("scope")).toBe(
    "chat:write,channels:join,channels:read,groups:read,files:write",
  );
  expect(authorize.searchParams.get("redirect_uri")).toBe(`${BASE}/api/connections/slack/callback`);
  const state = authorize.searchParams.get("state") ?? "";
  await page.goto("/api/connections/slack/callback?code=fake-code-1234567&state=FORGED-STATE");
  await expect(page).toHaveURL(/error=slack_state/);
  await page.goto(`/api/connections/slack/callback?code=fake-code-1234567&state=${state}`);
  await expect(page).toHaveURL(/error=slack_state/);
  await page.goto("/api/connections/slack/callback?error=access_denied");
  await expect(page).toHaveURL(/error=slack_denied/);
  expect(await connectionsFor(orgId, "slack")).toHaveLength(0);
});

test("Discord connect accepts only a Discord webhook address", async () => {
  await page.goto("/app/connections/discord");
  await expect(page.getByRole("heading", { name: "Connect Discord" })).toBeVisible();
  await page.getByLabel("Webhook URL").fill("https://evil.example/api/webhooks/1/abc");
  await page.getByRole("button", { name: "Connect Discord" }).click();
  await expect(page.getByText(/not a Discord webhook address/)).toBeVisible();

  // Discord's host, but not a webhook path; and a request from another site.
  const bad = await page.request.post("/api/connections/discord", {
    data: { webhookUrl: "https://discord.com/api/users/@me", channelType: "forum" },
    headers: { origin: BASE, "content-type": "application/json" },
  });
  expect(bad.status()).toBe(400);
  const cross = await page.request.post("/api/connections/discord", {
    data: {
      webhookUrl: `https://discord.com/api/webhooks/123456789012345678/${"a".repeat(68)}`,
      channelType: "forum",
    },
    headers: { origin: "https://evil.example", "content-type": "application/json" },
  });
  expect(cross.status()).toBe(403);
  expect(await connectionsFor(orgId, "discord")).toHaveLength(0);
});

test("Trello connect needs a flow started from our app", async () => {
  const res = await page.request.post("/api/connections/trello", {
    data: { token: "a".repeat(40) },
    headers: { origin: BASE, "content-type": "application/json" },
  });
  expect(res.status()).toBe(400);
  expect((await res.json()).error).toContain("expired");
  expect(await connectionsFor(orgId, "trello")).toHaveLength(0);
});

test("OpenAI key: bad keys are rejected and never stored", async () => {
  await page.goto("/app/settings/ai");
  await page.getByLabel("OpenAI API key").fill("not-a-key");
  await page.getByRole("button", { name: "Verify and save" }).click();
  await expect(page.locator("p[role=alert]")).toBeVisible();

  await page.getByLabel("OpenAI API key").fill(`sk-${"x".repeat(48)}`);
  await page.getByRole("button", { name: "Verify and save" }).click();
  await expect(page.locator("p[role=alert]")).toContainText(/rejected|reach OpenAI|doesn't look/i);
  const rows = await ownerDb()
    .select()
    .from(schema.aiSettings)
    .where(eq(schema.aiSettings.orgId, orgId));
  expect(rows).toHaveLength(0);
});

test("OpenAI key: a real key is verified, sealed, write-only and removable", async () => {
  test.skip(!hasOpenAi, "no OPENAI_API_KEY");
  const key = env.OPENAI_API_KEY as string;
  await page.goto("/app/settings/ai");
  await page.getByLabel("OpenAI API key").fill(key);
  await page.getByRole("button", { name: "Verify and save" }).click();
  await expect(page.getByText("Key verified and saved.")).toBeVisible();
  await expect(page.getByLabel("Replace key")).toHaveValue(""); // the typed key does not linger in the form

  const hint = `sk-…${key.slice(-4)}`;
  await expect(page.getByText(hint, { exact: true })).toBeVisible();
  expect(await page.content()).not.toContain(key); // never rendered anywhere on the page

  const [row] = await ownerDb()
    .select()
    .from(schema.aiSettings)
    .where(eq(schema.aiSettings.orgId, orgId));
  expect(row?.keyHint).toBe(hint);
  expect(row?.keySealed).toMatch(/^v1:/);
  expect(row?.keySealed).not.toContain(key);
  // Only the worker's private key can open it, and only for this workspace's record.
  expect(
    await openSecret(
      row?.keySealed ?? "",
      { orgId, recordId: orgId, purpose: "ai.key" },
      privateKeyring(),
    ),
  ).toBe(key);
  await expect(
    openSecret(
      row?.keySealed ?? "",
      { orgId: "someone-else", recordId: "someone-else", purpose: "ai.key" },
      privateKeyring(),
    ),
  ).rejects.toThrow();

  page.once("dialog", (d) => d.accept());
  await page.getByRole("button", { name: "Remove key" }).click();
  await expect(page.getByText("No key saved.")).toBeVisible();
  expect(
    await ownerDb().select().from(schema.aiSettings).where(eq(schema.aiSettings.orgId, orgId)),
  ).toHaveLength(0);
});

test("Trello (live): connect, choose a board and list, token never exposed", async () => {
  test.skip(!hasTrello, "no Trello credentials");
  const token = env.TRELLO_TOKEN as string;
  // Start the flow like the Connect button does (sets our one-time cookie, redirects to Trello).
  const start = await page.request.get("/api/connections/trello/start", { maxRedirects: 0 });
  expect(start.status()).toBe(307);
  const authorize = new URL(start.headers().location ?? "");
  expect(authorize.origin + authorize.pathname).toBe("https://trello.com/1/authorize");
  expect(authorize.searchParams.get("scope")).toBe("read,write");
  expect(authorize.searchParams.get("return_url")).toBe(`${BASE}/app/connections/trello/callback`);
  // Stand in for Trello's consent screen: it sends the browser back with the token in the URL fragment.
  await page.goto(`/app/connections/trello/callback#token=${token}`);
  await expect(page).toHaveURL(/\/app\/connections\/[0-9a-f-]{36}\?connected=trello/, {
    timeout: 30_000,
  });
  await expect(
    page.getByText("Connected. Next, choose where new tickets should go."),
  ).toBeVisible();

  expect(page.url()).not.toContain(token);
  expect(await page.content()).not.toContain(token);
  const [row] = await connectionsFor(orgId, "trello");
  expect(row?.status).toBe("active");
  expect(JSON.stringify(row)).not.toContain(token);
  expect(row?.credentialsSealed).toMatch(/^v1:/);

  // Whatever board and list the test account has: names change (boards get renamed for demos).
  await expect(page.getByLabel("Board").locator("option")).not.toHaveCount(1);
  await page.getByLabel("Board").selectOption({ index: 1 });
  await expect(page.getByLabel("List for new cards")).toBeEnabled();
  await page.getByLabel("List for new cards").selectOption({ index: 1 });
  const chosen = `${await page.getByLabel("Board").locator("option:checked").innerText()} › ${await page.getByLabel("List for new cards").locator("option:checked").innerText()}`;
  await page.getByRole("button", { name: "Save target" }).click();
  await expect(page.getByText("Saved. New cards will be created here.")).toBeVisible();

  // Labels (ADR 0013): create a label on the board, use it for two levels, and "no label" for one.
  await page.reload();
  const labelName = `tf-e2e-${Date.now()}`;
  await page.getByLabel("5 · Critical").selectOption("__new");
  await page.getByLabel("Name").fill(labelName);
  await page.getByLabel("Colour").selectOption("red");
  await page.getByRole("button", { name: "Create on the board" }).click();
  await expect(page.getByLabel("5 · Critical")).toHaveValue(/^[0-9a-f]{24}$/);
  const labelId = await page.getByLabel("5 · Critical").inputValue();
  try {
    await page.getByLabel("4 · High").selectOption({ label: labelName });
    await page.getByLabel("1 · Lowest").selectOption("__none");
    await page.getByRole("button", { name: "Save labels" }).click();
    await expect(page.getByText("Saved. New tickets will use these labels.")).toBeVisible();
    const [saved] = await connectionsFor(orgId, "trello");
    const defaults = saved?.metadata.defaults as { labels?: unknown } | undefined;
    expect(defaults?.labels).toEqual({
      priorities: { "5": labelId, "4": labelId, "1": null },
      types: {},
    });
    // A label id that is not on the board is refused.
    const bad = await page.request.put(`/api/connections/${saved?.id}/labels`, {
      data: { priorities: { "3": "not-a-label" } },
      headers: { origin: BASE },
    });
    expect(bad.status()).toBe(400);
  } finally {
    await fetch(
      `https://api.trello.com/1/labels/${labelId}?key=${env.TRELLO_API_KEY}&token=${token}`,
      { method: "DELETE" },
    );
  }

  await page.goto("/app/connections");
  await expect(page.getByText(chosen)).toBeVisible();
  // Cleanup without revoking: that token is also used by your other tests and scripts.
  await ownerDb().delete(schema.connections).where(eq(schema.connections.orgId, orgId));
});

test("Jira (live): choose a project, see type and priority mappings, save", async () => {
  test.skip(!hasJira, "no Jira credentials");
  const saved = JSON.parse(readFileSync(jiraTokenFile, "utf8")) as { refresh_token: string };
  // Exchange the stored refresh token (Atlassian rotates it), keep the new one for the next run, and seed a connection.
  const tokens = await refreshJiraTokens({
    clientId: env.ATLASSIAN_CLIENT_ID as string,
    clientSecret: env.ATLASSIAN_CLIENT_SECRET as string,
    refreshToken: saved.refresh_token,
  });
  writeFileSync(
    jiraTokenFile,
    JSON.stringify({ access_token: tokens.accessToken, refresh_token: tokens.refreshToken }),
  );
  const sites = (await (
    await fetch("https://api.atlassian.com/oauth/token/accessible-resources", {
      headers: { authorization: `Bearer ${tokens.accessToken}` },
    })
  ).json()) as { id: string; name: string; url: string }[];
  const id = crypto.randomUUID();
  const ring = privateKeyring();
  await ownerDb()
    .insert(schema.connections)
    .values({
      id,
      orgId,
      provider: "jira",
      authType: "oauth",
      status: "active",
      credentialsSealed: await sealSecret(
        JSON.stringify(tokens),
        { orgId, recordId: id, purpose: "connection.credentials" },
        ring,
      ),
      metadata: { sites, cloudId: sites[0]?.id, siteName: sites[0]?.name, siteUrl: sites[0]?.url },
    });

  try {
    await page.goto(`/app/connections/${id}`);
    await page.getByLabel("Project for new issues").selectOption(env.JIRA_PROJECT_KEY as string);
    await expect(page.getByText("Issue type for each kind of ticket")).toBeVisible({
      timeout: 30_000,
    });
    // Suggested mappings are pre-filled: bugs map to the Bug issue type, P5 to Highest.
    await expect(page.getByLabel("Bug", { exact: true })).not.toHaveValue("");
    await expect(page.getByLabel(/P5/)).not.toHaveValue("");
    await page.getByRole("button", { name: "Save target" }).click();
    await expect(
      page.getByText("Saved. New issues will be created in this project."),
    ).toBeVisible();

    const [row] = await connectionsFor(orgId, "jira");
    if (!row) throw new Error("the Jira connection was not found");
    const d = (
      row.metadata as {
        defaults?: {
          projectKey: string;
          setupOk: boolean;
          issueTypeMap: Record<string, string>;
          priorityMap: Record<string, string>;
        };
      }
    ).defaults;
    expect(d?.projectKey).toBe(env.JIRA_PROJECT_KEY);
    expect(d?.setupOk).toBe(true);
    expect(Object.keys(d?.issueTypeMap ?? {})).toHaveLength(8);
    expect(Object.keys(d?.priorityMap ?? {})).toHaveLength(5);
    expect(JSON.stringify(row?.metadata)).not.toContain(tokens.accessToken);

    // Labels (ADR 0013): a new Jira label for bugs, none for features. Jira labels are only created on use.
    await page.reload();
    await page.locator("#label-t-bug").selectOption("__new");
    await page.getByLabel("Name").fill("has space");
    await page.getByRole("button", { name: "Add" }).click();
    await expect(page.getByText("Jira labels can't contain spaces.")).toBeVisible();
    await page.getByLabel("Name").fill("customer-bug");
    await page.getByRole("button", { name: "Add" }).click();
    await expect(page.locator("#label-t-bug")).toHaveValue("customer-bug");
    await page.locator("#label-t-feature").selectOption("__none");
    await page.getByRole("button", { name: "Save labels" }).click();
    await expect(page.getByText("Saved. New tickets will use these labels.")).toBeVisible();
    const [withLabels] = await connectionsFor(orgId, "jira");
    const dl = withLabels?.metadata.defaults as { typeLabels?: unknown } | undefined;
    expect(dl?.typeLabels).toEqual({ bug: "customer-bug", feature: null });
  } finally {
    // Tokens may have been refreshed by the worker: keep the newest refresh token for the next run.
    const [row] = await ownerDb()
      .select()
      .from(schema.connections)
      .where(eq(schema.connections.id, id));
    if (row?.credentialsSealed) {
      const latest = JSON.parse(
        await openSecret(
          row.credentialsSealed,
          { orgId, recordId: id, purpose: "connection.credentials" },
          ring,
        ),
      ) as { accessToken: string; refreshToken: string };
      writeFileSync(
        jiraTokenFile,
        JSON.stringify({ access_token: latest.accessToken, refresh_token: latest.refreshToken }),
      );
    }
    await ownerDb().delete(schema.connections).where(eq(schema.connections.id, id));
  }
});

/**
 * Shows our settings page the way Crisp does: inside a sandboxed iframe on app.crisp.chat (a stand-in
 * page served by the test). No same-origin access, so no cookies: exactly what Crisp's reviewer had.
 */
async function openInsideCrisp(p: Page, settingsPath: string) {
  const host = "https://app.crisp.chat/triagefox-e2e-host";
  await p.route(host, (route) =>
    route.fulfill({
      contentType: "text/html",
      body: `<!doctype html><title>Crisp</title><iframe id="plugin" style="width:600px;height:600px"
        sandbox="allow-forms allow-scripts allow-popups" src="${BASE}${settingsPath}"></iframe>`,
    }),
  );
  await p.goto(host);
  return p.frameLocator("#plugin");
}

test("Crisp (live): link a real website with a code typed into the settings page inside Crisp", async ({
  browser,
}) => {
  test.skip(!hasCrisp, "no Crisp plugin credentials");
  test.skip(await crispWebsiteInRealUse(env.CRISP_WEBSITE_ID), REAL_USE_REASON);
  const websiteId = env.CRISP_WEBSITE_ID as string;
  // Crisp gives the settings page this per-website token; we read the same value from Crisp's API.
  const crisp = new CrispPluginClient({
    identifier: env.CRISP_PLUGIN_ID as string,
    key: env.CRISP_PLUGIN_KEY as string,
    pluginId: env.CRISP_PLUGIN_UUID as string,
  });
  const token = await crisp.getSubscriptionToken(websiteId);
  const settingsPath = `/crisp/link?website_id=${websiteId}&token=${token}&locale=en`;

  // In TriageFox: get a code.
  await page.goto("/app/connections");
  await page.getByRole("button", { name: "Connect Crisp" }).click();
  const code = (await page.getByTestId("crisp-link-code").textContent()) ?? "";

  // In Crisp: the settings page, sandboxed. A wrong code is refused in place.
  const crispTab = await (await browser.newContext()).newPage();
  const frame = await openInsideCrisp(crispTab, settingsPath);
  await frame.getByLabel("Connection code").fill("TF-ZZZZ-ZZZZ");
  await frame.getByRole("button", { name: "Connect" }).click();
  await expect(frame.getByText(/isn't valid or has expired/)).toBeVisible();
  await frame.getByLabel("Connection code").fill(code.toLowerCase());
  await frame.getByRole("button", { name: "Connect" }).click();
  await expect(frame.getByText("Connected. You can close this.")).toBeVisible();

  // TriageFox notices by itself and moves on.
  await expect(page).toHaveURL(/\/app\/connections\/[0-9a-f-]{36}\?connected=crisp/, {
    timeout: 20_000,
  });
  const [row] = await connectionsFor(orgId, "crisp");
  if (!row) throw new Error("the Crisp connection was not found");
  expect((row.metadata as { websiteId: string }).websiteId).toBe(websiteId);
  expect(row.credentialsSealed).toBeNull(); // nothing secret is stored for Crisp

  // A different workspace cannot take the same Crisp website, and the used code is gone.
  const ctx = await browser.newContext();
  const other = await ctx.newPage();
  await signUpWithWorkspace(other, newUser("Other"), `Other ${Date.now()}`);
  await other.goto("/app/connections");
  await other.getByRole("button", { name: "Connect Crisp" }).click();
  const otherCode = (await other.getByTestId("crisp-link-code").textContent()) ?? "";
  // (The page now shows "Connected"; the form only appears for unlinked websites.)
  const res = await crispTab.request.post(`${BASE}/crisp/link/connect`, {
    form: { website_id: websiteId, token, code: otherCode },
    maxRedirects: 0,
  });
  expect(res.headers().location).toContain("result=taken");
  const reuse = await crispTab.request.post(`${BASE}/crisp/link/connect`, {
    form: { website_id: websiteId, token, code },
    maxRedirects: 0,
  });
  expect(reuse.headers().location).toContain("result=bad_code");
  await ctx.close();
  await crispTab.context().close();

  // Health check: the plugin is still installed, so the link stays active.
  await page.goto("/app/connections");
  await page.getByRole("button", { name: "Check connection" }).click();
  await expect(page.getByText("Connection is working.")).toBeVisible();
  await ownerDb()
    .delete(schema.connections)
    .where(and(eq(schema.connections.orgId, orgId), eq(schema.connections.provider, "crisp")));
});

test("connections are private to their workspace, and members cannot manage them", async ({
  browser,
}) => {
  // A connection belonging to this workspace (no credentials needed to test access rules).
  const id = crypto.randomUUID();
  await ownerDb()
    .insert(schema.connections)
    .values({
      id,
      orgId,
      provider: "trello",
      authType: "token",
      status: "active",
      metadata: { username: "acme" },
    });

  // Another workspace's owner: cannot see, change, check or disconnect it.
  const ctxB = await browser.newContext();
  const b = await ctxB.newPage();
  await signUpWithWorkspace(b, newUser("Rival"), `Rival ${Date.now()}`);
  await b.goto("/app/connections");
  await expect(b.getByText("@acme")).toHaveCount(0);
  const headers = { origin: BASE };
  expect((await b.request.delete(`/api/connections/${id}`, { headers })).status()).toBe(404);
  expect((await b.request.post(`/api/connections/${id}/check`, { headers })).status()).toBe(404);
  expect((await b.request.get(`/api/connections/${id}/targets?kind=boards`)).status()).toBe(404);
  expect(
    (
      await b.request.put(`/api/connections/${id}/targets`, {
        headers,
        data: { boardId: "x", listId: "y" },
      })
    ).status(),
  ).toBe(404);
  await b.goto(`/app/connections/${id}`);
  await expect(b.getByText(/404|could not be found|not found/i).first()).toBeVisible();
  await ctxB.close();

  // A plain member of the workspace: sees the page but cannot connect, change keys or disconnect.
  const member = newUser("Member");
  const invitePath = await inviteMember(page, member.email, "member");
  const ctxM = await browser.newContext();
  const m = await ctxM.newPage();
  await m.goto(invitePath);
  await signUp(m, member, invitePath);
  await m.getByRole("button", { name: "Accept invitation" }).click();
  // The invitation page also shows the workspace name: wait until joining has finished.
  await m.waitForURL(/\/app$/);
  await expect(m.getByRole("heading", { name: wsName })).toBeVisible();
  await m.goto("/app/connections");
  await expect(m.getByText("Only owners and admins can add or change connections.")).toBeVisible();
  await expect(m.getByRole("link", { name: /^Connect (Trello|Jira Cloud|another)/ })).toHaveCount(
    0,
  );
  expect((await m.request.delete(`/api/connections/${id}`, { headers })).status()).toBe(403);
  expect(
    (
      await m.request.post("/api/ai-key", { headers, data: { key: `sk-${"y".repeat(48)}` } })
    ).status(),
  ).toBe(403);
  expect((await m.request.get("/api/connections/trello/start", { maxRedirects: 0 })).status()).toBe(
    307,
  );
  // Cross-site requests are refused even with valid cookies.
  expect(
    (
      await page.request.delete(`/api/connections/${id}`, {
        headers: { origin: "https://evil.example" },
      })
    ).status(),
  ).toBe(403);
  await ctxM.close();

  expect((await connectionsFor(orgId, "trello")).some((r) => r.id === id)).toBe(true); // nothing was deleted
  await ownerDb().delete(schema.connections).where(eq(schema.connections.id, id));
});

test("a connection Trello no longer accepts shows 'Reconnect needed'; disconnecting removes it", async () => {
  test.skip(!env.TRELLO_API_KEY, "Trello is not configured");
  // A token Trello does not know (safe: nothing real is revoked). Sealed exactly like a real one.
  const id = crypto.randomUUID();
  await ownerDb()
    .insert(schema.connections)
    .values({
      id,
      orgId,
      provider: "trello",
      authType: "token",
      status: "active",
      metadata: { username: "olduser" },
      credentialsSealed: await sealSecret(
        JSON.stringify({ token: "0".repeat(64) }),
        { orgId, recordId: id, purpose: "connection.credentials" },
        privateKeyring(),
      ),
    });

  await page.goto("/app/connections");
  await expect(page.getByText("@olduser")).toBeVisible();
  await page.getByRole("button", { name: "Check connection" }).click();
  await expect(page.getByText(/no longer accepts this connection/i).first()).toBeVisible({
    timeout: 20_000,
  });
  await expect(page.getByText("Reconnect needed")).toBeVisible();
  expect((await connectionsFor(orgId, "trello"))[0]?.status).toBe("revoked");

  page.once("dialog", (d) => d.accept());
  await page.getByRole("button", { name: "Disconnect" }).click();
  await expect(page.getByText("@olduser")).toHaveCount(0, { timeout: 20_000 });
  expect(await connectionsFor(orgId, "trello")).toHaveLength(0);
  // The audit trail recorded it (ids only), through row-level security.
  const audit = await ownerDb()
    .select()
    .from(schema.auditLog)
    .where(eq(schema.auditLog.orgId, orgId));
  expect(audit.map((a) => a.action)).toContain("connection.removed");
  expect(JSON.stringify(audit)).not.toContain("0".repeat(64));
});
