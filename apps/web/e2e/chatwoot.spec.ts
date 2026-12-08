import { createHmac, randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { type APIRequestContext, expect, type Page, test } from "@playwright/test";
import { encryptHookSecret } from "@triagefox/crypto";
import { eq, schema } from "@triagefox/db";
import { closeOwnerDb, ownerDb } from "./db";
import { newUser, signUpWithWorkspace } from "./helpers";

// Chatwoot (ADR 0018). No live Chatwoot here: the connect form, the hosted address guard and the signed
// hook route are checked against our own server. The live connect test is in docs/integrations/chatwoot.md.
const env = process.env;
const fixture = join(
  import.meta.dirname,
  "..",
  "..",
  "..",
  "packages/connectors/src/__fixtures__/chatwoot/hook-message-customer.json",
);

test.describe.configure({ mode: "serial" });
test.skip(!env.HOOK_SECRETS_KEY, "Chatwoot is not configured (HOOK_SECRETS_KEY)");

const owner = newUser("Owner");
let page: Page;
const wsName = `Chatwoot ${Date.now()}`;
let orgId: string;

test.beforeAll(async ({ browser }) => {
  page = await (await browser.newContext()).newPage();
  await signUpWithWorkspace(page, owner, wsName);
  const [org] = await ownerDb()
    .select()
    .from(schema.organization)
    .where(eq(schema.organization.name, wsName));
  if (!org) throw new Error("workspace not found");
  orgId = org.id;
});

test.afterAll(async () => {
  if (orgId) await ownerDb().delete(schema.connections).where(eq(schema.connections.orgId, orgId));
  await closeOwnerDb();
});

const chatwootRows = () =>
  ownerDb()
    .select()
    .from(schema.connections)
    .where(eq(schema.connections.orgId, orgId))
    .then((rows) => rows.filter((r) => r.provider === "chatwoot"));

test("Chatwoot is listed and its connect page explains what to prepare", async () => {
  await page.goto("/app/connections");
  await expect(page.getByRole("heading", { name: /^Chatwoot/ })).toBeVisible();
  await page.getByRole("link", { name: "Connect Chatwoot" }).click();
  await expect(page).toHaveURL(/\/app\/connections\/chatwoot$/);
  await expect(page.getByText(/Administrator/).first()).toBeVisible();
  await expect(page.getByLabel("Access token")).toHaveAttribute("type", "password");
  // Not pre-filled: a self-hosted user who skims the form must not send their token to Chatwoot Cloud.
  await expect(page.getByLabel("Chatwoot address")).toHaveValue("");
  await expect(page.getByText(/access tokens need a paid plan/)).toBeVisible();
});

test("the form refuses bad input, and hosted refuses a Chatwoot on a private address", async () => {
  test.skip(env.APP_MODE === "selfhost", "self-host may allow private addresses");
  await page.goto("/app/connections/chatwoot");
  await page.getByLabel("Chatwoot address").fill("http://127.0.0.1:3010");
  await page.getByLabel("Account number").fill("1");
  await page.getByLabel("Access token").fill("short");
  await page.getByRole("button", { name: "Connect Chatwoot" }).click();
  await expect(page.locator("form [role=alert]")).toContainText(/Check the Chatwoot address/);

  await page.getByLabel("Access token").fill("aaaaaaaaaaaaaaaaaaaaaaaa");
  await page.getByRole("button", { name: "Connect Chatwoot" }).click();
  await expect(page.locator("form [role=alert]")).toContainText(
    /could not reach the Chatwoot API/,
    {
      timeout: 20_000,
    },
  );
  expect(await chatwootRows()).toHaveLength(0);
});

/** POST a hook the way Chatwoot 4.11+ does: `sha256=HMAC(secret, "<ts>.<body>")`, seconds timestamp. */
function sendHook(
  request: APIRequestContext,
  connectionId: string,
  secret: string,
  opts: { ts?: number; tamper?: boolean } = {},
) {
  const body = JSON.stringify(JSON.parse(readFileSync(fixture, "utf8")).body);
  const ts = String(opts.ts ?? Math.floor(Date.now() / 1000));
  const signature = `sha256=${createHmac("sha256", secret).update(`${ts}.${body}`).digest("hex")}`;
  return request.post(`/api/webhooks/chatwoot/${connectionId}`, {
    data: opts.tamper ? `${body} ` : body,
    headers: {
      "content-type": "application/json",
      "x-chatwoot-timestamp": ts,
      "x-chatwoot-signature": signature,
      "x-chatwoot-delivery": randomUUID(),
    },
  });
}

test("the hook route takes only fresh hooks signed with that connection's secret", async ({
  request,
}) => {
  const id = randomUUID();
  const secret = "e2e-chatwoot-hook-secret";
  await ownerDb()
    .insert(schema.connections)
    .values({
      id,
      orgId,
      provider: "chatwoot",
      authType: "token",
      status: "active",
      metadata: {
        baseUrl: `https://cw-${id.slice(0, 8)}.invalid`,
        accountId: 1,
        webhookId: 1,
        inboxIds: null,
        hookSecret: encryptHookSecret(
          secret,
          { orgId, recordId: id, purpose: "connection.hookSecret" },
          env.HOOK_SECRETS_KEY ?? "",
        ),
      },
    });
  // A long quiet window: the worker would otherwise try to read this made-up Chatwoot.
  const [automation] = await ownerDb()
    .insert(schema.automations)
    .values({
      orgId,
      sourceConnectionId: id,
      name: "Chatwoot to tickets",
      enabled: true,
      settings: { ...schema.defaultAutomationSettings, quietWindowSec: 1800 },
    })
    .returning();
  const threads = () =>
    ownerDb()
      .select()
      .from(schema.threads)
      .where(eq(schema.threads.automationId, automation?.id ?? ""));

  expect((await sendHook(request, id, "someone-elses-secret")).status()).toBe(401);
  expect((await sendHook(request, id, secret, { tamper: true })).status()).toBe(401);
  expect(
    (await sendHook(request, id, secret, { ts: Math.floor(Date.now() / 1000) - 3600 })).status(),
  ).toBe(401);
  expect(await threads()).toHaveLength(0);

  expect((await sendHook(request, id, secret)).status()).toBe(200);
  const [thread] = await threads();
  expect(thread?.sourceId).toBe("1");
  // Identifiers only: the message text never reaches the database.
  const events = await ownerDb()
    .select()
    .from(schema.sourceEvents)
    .where(eq(schema.sourceEvents.orgId, orgId));
  expect(JSON.stringify(events)).not.toContain("Checkout crashes");

  // An unknown connection is acknowledged without doing anything.
  expect((await sendHook(request, randomUUID(), secret)).status()).toBe(200);
});
