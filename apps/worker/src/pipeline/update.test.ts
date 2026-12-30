import { generateKeyPairSync, randomUUID } from "node:crypto";
import { generateKeyPair, type PrivateKeyring, sealSecret } from "@triagefox/crypto";
import { createDb, type Db, eq, schema, withOrg } from "@triagefox/db";
import type { DeliverPayload } from "@triagefox/pipeline";
import { Redis } from "ioredis";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { type Ctx, sealCredentials } from "../rpc/context";
import { FakeNet, type Route } from "./fake-net";
import { createUpdate } from "./update";

const db: Db = createDb(process.env.DATABASE_URL ?? "", { max: 5 });
const owner: Db = createDb(process.env.DATABASE_MIGRATION_URL ?? "", { max: 1 });
const redis = new Redis(process.env.REDIS_URL ?? "", { maxRetriesPerRequest: null });
const orgId = `org_${randomUUID()}`;
const net = new FakeNet();
let keyring: PrivateKeyring;
let ctx: Ctx;
const log = { info() {}, warn() {}, error() {} };
const delivered: DeliverPayload[] = [];
let conversationFiles: { fingerprint: string; name: string; url: string }[] = [];

const run = () =>
  createUpdate({
    ctx,
    enqueueDelivery: async (p) => void delivered.push(p),
    crisp: () => ({
      fetchConversation: async () => ({
        sessionId: "sess",
        websiteId: "w",
        sourceId: "sess",
        url: "https://app.crisp.chat/website/w/inbox/sess/",
        fileHosts: ["storage.crisp.chat"],
        state: "open" as const,
        updatedAt: Date.now(),
        customer: {},
        messages: conversationFiles.map((f, i) => ({
          fingerprint: f.fingerprint,
          timestamp: i,
          role: "customer" as const,
          kind: "file" as const,
          file: { name: f.name, url: f.url, mime: "image/png" },
        })),
      }),
      listConversations: async () => [],
    }),
    download: { fetch: net.fetch, resolve: async () => ["93.184.216.34"] },
  });

type Kind = "update" | "duplicate" | "resolved_in_chat";

const DISCORD_HOOK = `https://discord.com/api/webhooks/123456789012345678/${"a".repeat(68)}`;

/** An issue that already exists in Trello or Jira, plus an update waiting to be applied. */
async function world(
  tool: "trello" | "jira" | "linear" | "github" | "slack" | "discord",
  o: {
    public?: boolean;
    channelType?: "forum" | "text";
    kind?: Kind;
    text?: string;
    newPriority?: number;
    newDueDate?: string;
    attachmentIds?: string[];
    ticketStatus?: "ok" | "pending" | "failed" | "none";
    lastPushedAt?: Date;
  } = {},
) {
  const ins = <T>(fn: (tx: Parameters<Parameters<typeof withOrg>[2]>[0]) => Promise<T>) =>
    withOrg(db, orgId, fn);
  const [source] = await ins((tx) =>
    tx
      .insert(schema.connections)
      .values({
        orgId,
        provider: "crisp",
        authType: "plugin_install",
        status: "active",
        metadata: { websiteId: `w-${randomUUID()}` },
      })
      .returning(),
  );
  const [automation] = await ins((tx) =>
    tx
      .insert(schema.automations)
      .values({ orgId, sourceConnectionId: source?.id ?? "", name: "a", enabled: true })
      .returning(),
  );
  const [thread] = await ins((tx) =>
    tx
      .insert(schema.threads)
      .values({ orgId, automationId: automation?.id ?? "", sourceId: "sess" })
      .returning(),
  );
  const body =
    "## Summary\nCannot pay.\n\n---\nType: Bug · Priority: 3 (Medium) — x\nReported by 1 customer\nCreated by TriageFox";
  const [issue] = await ins((tx) =>
    tx
      .insert(schema.issues)
      .values({
        orgId,
        automationId: automation?.id ?? "",
        originThreadId: thread?.id ?? "",
        title: "Checkout fails",
        summary: "s",
        bodyMd: body,
        type: "bug",
        priority: 3,
        confidence: 0.9,
      })
      .returning(),
  );
  const [conn] = await ins((tx) =>
    tx
      .insert(schema.connections)
      .values({
        orgId,
        provider: tool,
        authType: tool === "trello" ? "token" : tool === "github" ? "github_app" : "oauth",
        status: "active",
        metadata:
          tool === "slack"
            ? { teamName: "Acme" }
            : tool === "discord"
              ? { guildId: "G1" }
              : tool === "trello"
                ? { memberId: "ME" }
                : tool === "github"
                  ? {
                      installationId: String(Math.floor(Math.random() * 1e9)),
                      botLogin: "triagefox[bot]",
                    }
                  : tool === "linear"
                    ? { appUserId: "APP" }
                    : { sites: [{ id: "CLOUD", name: "x", url: "https://x.atlassian.net" }] },
      })
      .returning(),
  );
  const creds =
    tool === "slack"
      ? { botToken: "xoxb-1" }
      : tool === "discord"
        ? { url: DISCORD_HOOK }
        : tool === "trello"
          ? { token: "TOK" }
          : {
              accessToken: "A",
              refreshToken: "R",
              expiresAt: Date.now() + 3_600_000,
              refreshedAt: Date.now(),
            };
  const sealed = await sealCredentials(ctx, { orgId, id: conn?.id ?? "" }, creds);
  await ins((tx) =>
    tx
      .update(schema.connections)
      .set({ credentialsSealed: sealed })
      .where(eq(schema.connections.id, conn?.id ?? "")),
  );
  const [dest] = await ins((tx) =>
    tx
      .insert(schema.automationDestinations)
      .values({
        orgId,
        automationId: automation?.id ?? "",
        connectionId: conn?.id ?? "",
        config:
          tool === "slack"
            ? { kind: "slack", channelId: "C1", minPriority: 1 }
            : tool === "discord"
              ? { kind: "discord", channelType: o.channelType ?? "forum", minPriority: 1 }
              : tool === "github"
                ? { kind: "github", owner: "acme", repo: "app", public: !!o.public }
                : tool === "linear"
                  ? { kind: "linear", teamId: "TEAM" }
                  : tool === "trello"
                    ? {
                        kind: "trello",
                        boardId: "B",
                        listId: "L",
                        labelIds: { priorities: { "3": "p3", "5": "p5" }, types: { bug: "tb" } },
                      }
                    : {
                        kind: "jira",
                        cloudId: "CLOUD",
                        projectKey: "TF",
                        issueTypeMap: { bug: "10001" },
                        priorityMap: { "5": "1", "3": "3" },
                      },
      })
      .returning(),
  );
  const [ticket] = await ins(async (tx) =>
    o.ticketStatus === "none"
      ? []
      : tx
          .insert(schema.destinationTickets)
          .values({
            orgId,
            issueId: issue?.id ?? "",
            destinationId: dest?.id ?? "",
            status: o.ticketStatus ?? "ok",
            externalId:
              tool === "slack"
                ? "C1/1.1"
                : tool === "discord"
                  ? "T1/M1"
                  : tool === "trello"
                    ? "card1"
                    : tool === "linear"
                      ? "ISS"
                      : tool === "github"
                        ? "acme/app#5"
                        : "10",
            externalKey:
              tool === "jira"
                ? "TF-10"
                : tool === "linear"
                  ? "ACME-12"
                  : tool === "github"
                    ? "#5"
                    : null,
            url:
              tool === "slack"
                ? "https://acme.slack.com/archives/C1/p11"
                : tool === "discord"
                  ? "https://discord.com/channels/G1/T1/M1"
                  : tool === "github"
                    ? "https://github.com/acme/app/issues/5"
                    : tool === "trello"
                      ? "https://trello.com/c/abc"
                      : tool === "linear"
                        ? "https://linear.app/acme/issue/ACME-12"
                        : "https://x.atlassian.net/browse/TF-10",
            lastPushedAt: o.lastPushedAt ?? new Date(Date.now() - 60_000),
          })
          .returning(),
  );
  const updateId = randomUUID();
  const contentSealed = await sealSecret(
    JSON.stringify({ text: o.text ?? "It also fails on iPad." }),
    { orgId, recordId: updateId, purpose: "issue_update.content" },
    keyring,
  );
  await ins((tx) =>
    tx.insert(schema.issueUpdates).values({
      id: updateId,
      orgId,
      issueId: issue?.id ?? "",
      threadId: thread?.id ?? "",
      kind: o.kind ?? "update",
      contentSealed,
      attachmentIds: o.attachmentIds ?? [],
      newPriority: o.newPriority ?? null,
      newDueDate: o.newDueDate ?? null,
    }),
  );
  return {
    p: { orgId, updateId, destinationId: dest?.id ?? "" },
    issueId: issue?.id ?? "",
    threadId: thread?.id ?? "",
    ticketId: ticket?.id ?? "",
    connId: conn?.id ?? "",
  };
}

const kinds = (threadId: string) =>
  withOrg(db, orgId, (tx) =>
    tx.select().from(schema.activityLog).where(eq(schema.activityLog.threadId, threadId)),
  ).then((r) => r.map((x) => x.kind));
const bodies = (method: string, path: RegExp) =>
  net.calls
    .filter((c) => c.method === method && path.test(c.url.pathname))
    .map((c) => (typeof c.body === "string" ? JSON.parse(c.body) : c.body));

const trelloBase: Route = ({ method, url }) => {
  if (url.hostname !== "api.trello.com") return;
  if (method === "GET" && url.pathname === "/1/cards/card1")
    return { body: { id: "card1", closed: false, idLabels: ["p3", "tb"], desc: "" } };
  if (method === "GET" && url.pathname.endsWith("/actions")) return { body: [] };
  return { body: {} };
};
const jiraBase: Route = ({ method, url }) => {
  if (url.hostname !== "api.atlassian.com") return;
  if (method === "GET" && url.pathname.endsWith("/myself")) return { body: { accountId: "ME" } };
  if (method === "GET" && url.pathname.endsWith("/changelog"))
    return { body: { values: [], isLast: true } };
  if (method === "GET" && url.pathname.endsWith("/issue/TF-10"))
    return { body: { fields: { status: { statusCategory: { key: "indeterminate" } } } } };
  return { body: {} };
};

const linearOps = () =>
  net.calls
    .filter((c) => c.url.hostname === "api.linear.app")
    .map(
      (c) => JSON.parse(String(c.body)) as { query: string; variables: Record<string, unknown> },
    );
const linearBase =
  (o: { state?: string; edits?: { actorId: string | null; bot?: boolean }[] } = {}): Route =>
  ({ url, body }) => {
    if (url.hostname !== "api.linear.app") return;
    const { query } = JSON.parse(String(body)) as { query: string };
    if (query.includes("history"))
      return {
        body: {
          data: {
            issue: {
              history: {
                nodes: (o.edits ?? []).map((e) => ({
                  createdAt: new Date().toISOString(),
                  actorId: e.actorId,
                  updatedDescription: true,
                  botActor: e.bot ? { id: "b" } : null,
                })),
              },
            },
          },
        },
      };
    if (query.includes("issue(id"))
      return {
        body: {
          data: {
            issue: {
              id: "ISS",
              description: "",
              updatedAt: new Date().toISOString(),
              archivedAt: null,
              trashed: false,
              state: { type: o.state ?? "started" },
            },
          },
        },
      };
    return { body: { data: { ok: { success: true } } } };
  };

beforeAll(async () => {
  const kp = await generateKeyPair();
  keyring = {
    currentVersion: 1,
    publicKeys: { 1: kp.publicKey },
    privateKeys: { 1: kp.privateKey },
  };
  ctx = {
    db,
    redis,
    keyring,
    log,
    fetch: net.fetch,
    config: {
      TRELLO_API_KEY: "KEY",
      ATLASSIAN_CLIENT_ID: "id",
      ATLASSIAN_CLIENT_SECRET: "secret",
      LINEAR_CLIENT_ID: "lid",
      LINEAR_CLIENT_SECRET: "lsecret",
      GITHUB_APP_ID: "1",
      GITHUB_APP_SLUG: "triagefox",
      GITHUB_APP_CLIENT_ID: "Iv1.x",
      GITHUB_APP_CLIENT_SECRET: "gsecret",
      GITHUB_APP_PRIVATE_KEY: generateKeyPairSync("rsa", { modulusLength: 2048 })
        .privateKey.export({ type: "pkcs1", format: "pem" })
        .toString(),
      APP_URL: "http://localhost:3000",
    } as Ctx["config"],
  };
});
afterAll(async () => {
  await owner.$client.unsafe("delete from connections where org_id = $1", [orgId]);
  await db.$client.end();
  await owner.$client.end();
  redis.disconnect();
});

describe("Trello follow-ups", () => {
  it("comments once, swaps the priority label, sets the due date and refreshes the description", async () => {
    net.reset();
    net.routes.push(trelloBase);
    const w = await world("trello", { newPriority: 5, newDueDate: "2026-11-03" });
    await run()(w.p);
    await run()(w.p); // a repeated job changes nothing

    const comments = bodies("POST", /\/cards\/card1\/actions\/comments$/);
    expect(comments).toHaveLength(1);
    expect(comments[0].text).toContain("Customer added:");
    expect(comments[0].text).toContain("It also fails on iPad.");
    const puts = bodies("PUT", /\/cards\/card1$/);
    expect(puts).toContainEqual({ idLabels: "tb,p5" }); // p3 removed, p5 added
    expect(puts).toContainEqual({ due: "2026-11-03T12:00:00.000Z" });
    expect(puts.some((b) => typeof b.desc === "string")).toBe(true);
    expect(await kinds(w.threadId)).toContain("ticket_updated");
  });

  it("leaves the description alone when a person edited it", async () => {
    net.reset();
    net.routes.push(
      ({ method, url }) =>
        method === "GET" && url.pathname.endsWith("/actions")
          ? { body: [{ date: new Date().toISOString(), idMemberCreator: "SOMEONE_ELSE" }] }
          : undefined,
      trelloBase,
    );
    const w = await world("trello", { newPriority: 5 });
    await run()(w.p);
    expect(bodies("POST", /comments$/)).toHaveLength(1); // the comment still goes through
    expect(bodies("PUT", /\/cards\/card1$/).some((b) => typeof b.desc === "string")).toBe(false);
    expect(await kinds(w.threadId)).toContain("description_kept");
  });

  it("our own earlier description edit does not count as a person's edit", async () => {
    net.reset();
    net.routes.push(
      ({ method, url }) =>
        method === "GET" && url.pathname.endsWith("/actions")
          ? { body: [{ date: new Date().toISOString(), idMemberCreator: "ME" }] }
          : undefined,
      trelloBase,
    );
    const w = await world("trello", { newPriority: 5 });
    await run()(w.p);
    expect(bodies("PUT", /\/cards\/card1$/).some((b) => typeof b.desc === "string")).toBe(true);
  });

  it("'possibly resolved in chat' is a comment only", async () => {
    net.reset();
    net.routes.push(trelloBase);
    const w = await world("trello", {
      kind: "resolved_in_chat",
      text: "Disabling the extension fixed it.",
    });
    await run()(w.p);
    expect(bodies("POST", /comments$/)[0].text).toContain("Possibly resolved in chat:");
    expect(bodies("PUT", /\/cards\/card1$/)).toHaveLength(0);
  });

  it("uploads new screenshots from the follow-up", async () => {
    net.reset();
    net.routes.push(trelloBase);
    net.files.set("/new.png", new Uint8Array([1, 2]));
    conversationFiles = [
      { fingerprint: "f9", name: "new.png", url: "https://storage.crisp.chat/new.png" },
    ];
    const w = await world("trello", { attachmentIds: ["f9"] });
    await run()(w.p);
    const uploads = net.calls.filter(
      (c) => c.method === "POST" && c.url.pathname === "/1/cards/card1/attachments",
    );
    expect(uploads).toHaveLength(1);
    expect(uploads[0]?.body).toBeInstanceOf(FormData);
    conversationFiles = [];
  });

  it("another customer's report on a closed card opens a new ticket that points to the old one", async () => {
    net.reset();
    net.routes.push(
      ({ method, url }) =>
        method === "GET" && url.pathname === "/1/cards/card1"
          ? { body: { id: "card1", closed: true, idLabels: [], desc: "" } }
          : undefined,
      trelloBase,
    );
    delivered.length = 0;
    const w = await world("trello", { kind: "duplicate", text: "Same problem here." });
    await run()(w.p);

    expect(bodies("POST", /comments$/)).toHaveLength(0);
    expect(delivered).toHaveLength(1);
    const [fresh] = await withOrg(db, orgId, (tx) =>
      tx
        .select()
        .from(schema.issues)
        .where(eq(schema.issues.id, delivered[0]?.issueId ?? "")),
    );
    expect(fresh?.bodyMd).toContain("Possible regression");
    expect(fresh?.title).toContain("(again)");
    expect(await kinds(w.threadId)).toContain("regression");
  });

  it("waits for a ticket that is still being created, then gives up cleanly", async () => {
    net.reset();
    net.routes.push(trelloBase);
    const w = await world("trello", { ticketStatus: "pending" });
    await expect(run()(w.p)).rejects.toThrow(/not delivered/);
    await run()(w.p, { finalAttempt: true });
    expect(net.calls).toHaveLength(0);
    expect(await kinds(w.threadId)).toContain("update_skipped");
  });

  it("a tool connected after the ticket was made gets the ticket first, then the follow-up", async () => {
    net.reset();
    net.routes.push(trelloBase);
    delivered.length = 0;
    const w = await world("trello", { kind: "duplicate", ticketStatus: "none" });
    await expect(run()(w.p)).rejects.toThrow(/not delivered/);
    expect(delivered).toEqual([
      { orgId, issueId: expect.any(String), destinationId: w.p.destinationId },
    ]);
    expect(net.calls).toHaveLength(0);
  });

  it("a ticket still being created is not queued a second time", async () => {
    net.reset();
    delivered.length = 0;
    const w = await world("trello", { ticketStatus: "pending" });
    await expect(run()(w.p)).rejects.toThrow(/not delivered/);
    expect(delivered).toHaveLength(0);
  });

  it("a revoked token pauses the connection", async () => {
    net.reset();
    net.routes.push(
      ({ method, url }) =>
        method === "POST" && url.pathname.endsWith("/comments") ? { status: 401 } : undefined,
      trelloBase,
    );
    const w = await world("trello");
    await run()(w.p);
    const [conn] = await withOrg(db, orgId, (tx) =>
      tx.select().from(schema.connections).where(eq(schema.connections.id, w.connId)),
    );
    expect(conn?.status).toBe("revoked");
  });
});

describe("Jira follow-ups", () => {
  it("comments in ADF, edits priority and due date, refreshes the description", async () => {
    net.reset();
    net.routes.push(jiraBase);
    const w = await world("jira", { newPriority: 5, newDueDate: "2026-11-03" });
    await run()(w.p);
    const comment = bodies("POST", /\/issue\/TF-10\/comment$/)[0];
    expect(comment.body.type).toBe("doc");
    expect(JSON.stringify(comment)).toContain("Customer added:");
    const edits = bodies("PUT", /\/issue\/TF-10$/);
    expect(edits).toContainEqual({ fields: { priority: { id: "1" } } });
    expect(edits).toContainEqual({ fields: { duedate: "2026-11-03" } });
    expect(edits.some((b) => b.fields?.description?.type === "doc")).toBe(true);
  });

  it("keeps a developer's description edit", async () => {
    net.reset();
    net.routes.push(
      ({ method, url }) =>
        method === "GET" && url.pathname.endsWith("/changelog")
          ? {
              body: {
                values: [
                  {
                    created: new Date().toISOString(),
                    author: { accountId: "DEV" },
                    items: [{ field: "description" }],
                  },
                ],
                isLast: true,
              },
            }
          : undefined,
      jiraBase,
    );
    const w = await world("jira", { newPriority: 5 });
    await run()(w.p);
    expect(bodies("PUT", /\/issue\/TF-10$/).some((b) => b.fields?.description)).toBe(false);
    expect(await kinds(w.threadId)).toContain("description_kept");
  });

  it("a duplicate of a Done issue opens a new ticket", async () => {
    net.reset();
    net.routes.push(
      ({ method, url }) =>
        method === "GET" && url.pathname.endsWith("/issue/TF-10")
          ? { body: { fields: { status: { statusCategory: { key: "done" } } } } }
          : undefined,
      jiraBase,
    );
    delivered.length = 0;
    const w = await world("jira", { kind: "duplicate" });
    await run()(w.p);
    expect(bodies("POST", /comment$/)).toHaveLength(0);
    expect(delivered).toHaveLength(1);
    expect(await kinds(w.threadId)).toContain("regression");
  });
});

describe("Linear follow-ups", () => {
  it("comments, updates priority and due date, and refreshes the description", async () => {
    net.reset();
    net.routes.push(linearBase({ edits: [{ actorId: "APP" }] })); // our own earlier edit
    const w = await world("linear", { newPriority: 5, newDueDate: "2026-12-01" });
    await run()(w.p);
    const ops = linearOps();
    const comment = ops.find((o) => o.query.includes("commentCreate"));
    expect(comment?.variables.input).toMatchObject({ issueId: "ISS" });
    expect(String((comment?.variables.input as { body?: string } | undefined)?.body)).toContain(
      "It also fails on iPad.",
    );
    const updates = ops
      .filter((o) => o.query.includes("issueUpdate"))
      .map((o) => o.variables.input);
    expect(updates).toContainEqual({ priority: 1, dueDate: "2026-12-01" });
    expect(
      updates.some((u) => typeof (u as { description?: string }).description === "string"),
    ).toBe(true);
  });

  it("keeps a teammate's description edit", async () => {
    net.reset();
    net.routes.push(linearBase({ edits: [{ actorId: "DEV" }] }));
    const w = await world("linear");
    await run()(w.p);
    const updates = linearOps().filter((o) => o.query.includes("issueUpdate"));
    expect(updates.some((u) => (u.variables.input as { description?: string }).description)).toBe(
      false,
    );
    expect(await kinds(w.threadId)).toContain("description_kept");
  });

  it("a duplicate of a completed issue opens a new ticket; a deleted issue is reported", async () => {
    net.reset();
    net.routes.push(linearBase({ state: "completed" }));
    delivered.length = 0;
    const w = await world("linear", { kind: "duplicate" });
    await run()(w.p);
    expect(linearOps().some((o) => o.query.includes("commentCreate"))).toBe(false);
    expect(delivered).toHaveLength(1);
    expect(await kinds(w.threadId)).toContain("regression");

    net.reset();
    net.routes.push(({ url }) =>
      url.hostname === "api.linear.app"
        ? {
            body: {
              errors: [
                { message: "Entity not found: Issue", extensions: { code: "INVALID_INPUT" } },
              ],
            },
          }
        : undefined,
    );
    const w2 = await world("linear");
    await run()(w2.p);
    expect(await kinds(w2.threadId)).toContain("update_failed");
  });
});

/** Fake GitHub: tokens, issue #5 (open or closed, its labels), and who last edited its description. */
const githubBase =
  (o: { closed?: boolean; editor?: string | null; gone?: boolean; movedTo?: string } = {}): Route =>
  ({ method, url }) => {
    if (url.hostname !== "api.github.com") return;
    if (url.pathname.endsWith("/access_tokens"))
      return {
        status: 201,
        body: { token: "ghs_x", expires_at: new Date(Date.now() + 3_600_000).toISOString() },
      };
    if (method === "GET" && url.pathname === "/repos/acme/app/issues/5")
      return o.gone
        ? { status: 404, body: { message: "Not Found" } }
        : {
            body: {
              number: 5,
              html_url: o.movedTo ?? "https://github.com/acme/app/issues/5",
              state: o.closed ? "closed" : "open",
              body: "x",
              labels: [{ name: "bug" }, { name: "P3 Medium" }, { name: "needs-design" }],
            },
          };
    if (method === "GET" && url.pathname === "/repos/acme/app/labels")
      return { body: [{ name: "bug", color: "d73a4a" }] };
    if (method === "POST" && url.pathname === "/graphql")
      return {
        body: {
          data: {
            repository: {
              issue: {
                lastEditedAt: o.editor ? new Date().toISOString() : null,
                editor: o.editor ? { login: o.editor } : null,
              },
            },
          },
        },
      };
    return { body: {} };
  };

describe("GitHub follow-ups (ADR 0020)", () => {
  it("comments, swaps the priority label, and refreshes the description", async () => {
    net.reset();
    net.routes.push(githubBase({ editor: "triagefox[bot]" })); // our own earlier edit
    const w = await world("github", { newPriority: 5, attachmentIds: ["f1"] });
    await run()(w.p);
    const [comment] = bodies("POST", /^\/repos\/acme\/app\/issues\/5\/comments$/);
    expect(comment.body).toContain("It also fails on iPad.");
    expect(comment.body).toContain("The customer attached 1 file in the conversation.");
    const patches = bodies("PATCH", /^\/repos\/acme\/app\/issues\/5$/);
    // The old priority label goes, other labels stay.
    expect(patches).toContainEqual({ labels: ["bug", "needs-design", "P5 Critical"] });
    expect(patches.some((x) => typeof x.body === "string")).toBe(true);
  });

  it("keeps a teammate's description edit", async () => {
    net.reset();
    net.routes.push(githubBase({ editor: "jane" }));
    const w = await world("github");
    await run()(w.p);
    expect(bodies("PATCH", /issues\/5$/).some((x) => typeof x.body === "string")).toBe(false);
    expect(await kinds(w.threadId)).toContain("description_kept");
  });

  it("in a public repo, a duplicate's comment never names the customer", async () => {
    net.reset();
    net.routes.push(githubBase());
    const w = await world("github", { public: true, kind: "duplicate" });
    await withOrg(db, orgId, (tx) =>
      tx
        .update(schema.issueUpdates)
        .set({ customerRef: "Jane Doe" })
        .where(eq(schema.issueUpdates.id, w.p.updateId)),
    );
    await run()(w.p);
    const [comment] = bodies("POST", /comments$/);
    expect(comment.body).not.toContain("Jane");
    expect(comment.body).toContain("Another customer reported this:");
  });

  it("a duplicate of a closed issue opens a new ticket; a deleted one is reported", async () => {
    net.reset();
    net.routes.push(githubBase({ closed: true }));
    delivered.length = 0;
    const w = await world("github", { kind: "duplicate" });
    await run()(w.p);
    expect(bodies("POST", /comments$/)).toHaveLength(0);
    expect(delivered).toHaveLength(1);
    expect(await kinds(w.threadId)).toContain("regression");

    net.reset();
    net.routes.push(githubBase({ gone: true }));
    const w2 = await world("github");
    await run()(w2.p);
    expect(await kinds(w2.threadId)).toContain("update_failed");
  });
});

describe("Slack and Discord follow-ups (ADR 0020)", () => {
  const slack: Route = ({ url }) => {
    if (url.hostname === "files.slack.com") return { body: "OK" };
    if (url.hostname !== "slack.com") return;
    if (url.pathname === "/api/files.getUploadURLExternal")
      return { body: { ok: true, upload_url: "https://files.slack.com/up/1", file_id: "F1" } };
    return { body: { ok: true, channel: "C1", ts: "2.2" } };
  };
  const json = (path: string) =>
    net.calls.filter((c) => c.url.pathname === path).map((c) => JSON.parse(String(c.body)));

  it("Slack: replies in the thread, adds the new screenshot there, and redraws the message", async () => {
    net.reset();
    net.routes.push(slack);
    net.files.set("/new.png", new Uint8Array([1, 2]));
    conversationFiles = [
      { fingerprint: "f1", name: "new.png", url: "https://storage.crisp.chat/new.png" },
    ];
    const w = await world("slack", { newPriority: 5, attachmentIds: ["f1"] });
    await withOrg(db, orgId, (tx) =>
      tx.update(schema.issues).set({ priority: 5 }).where(eq(schema.issues.id, w.issueId)),
    );
    await run()(w.p);
    await run()(w.p); // applied once only
    conversationFiles = [];

    const replies = json("/api/chat.postMessage");
    expect(replies).toHaveLength(1);
    expect(replies[0]).toMatchObject({ channel: "C1", thread_ts: "1.1" });
    expect(JSON.stringify(replies[0].blocks)).toContain("It also fails on iPad.");
    expect(json("/api/files.completeUploadExternal")[0]).toMatchObject({ thread_ts: "1.1" });
    const [redraw] = json("/api/chat.update");
    expect(redraw).toMatchObject({ channel: "C1", ts: "1.1" });
    expect(redraw.text).toContain("P5 Critical");
  });

  it("Slack: a duplicate is a thread reply, never a new ticket (messages cannot be closed)", async () => {
    net.reset();
    net.routes.push(slack);
    delivered.length = 0;
    const w = await world("slack", { kind: "duplicate" });
    await run()(w.p);
    expect(delivered).toHaveLength(0);
    expect(JSON.stringify(json("/api/chat.postMessage")[0].blocks)).toContain(
      "Another customer reported this:",
    );
  });

  it("Discord forum: replies inside the post and edits its first message", async () => {
    net.reset();
    net.routes.push(({ url }) =>
      url.hostname === "discord.com" ? { body: { id: "M9", channel_id: "T1" } } : undefined,
    );
    const w = await world("discord");
    await run()(w.p);
    const calls = net.calls.filter((c) => c.url.hostname === "discord.com");
    expect(calls[0]?.url.searchParams.get("thread_id")).toBe("T1");
    expect(JSON.parse(String(calls[0]?.body)).allowed_mentions).toEqual({ parse: [] });
    const edit = calls.find((c) => c.method === "PATCH");
    expect(edit?.url.pathname).toMatch(/\/messages\/M1$/);
    expect(edit?.url.searchParams.get("thread_id")).toBe("T1");
  });

  it("Discord text channel: a new message that links to the original", async () => {
    net.reset();
    net.routes.push(({ url }) =>
      url.hostname === "discord.com" ? { body: { id: "M9", channel_id: "C1" } } : undefined,
    );
    const w = await world("discord", { channelType: "text" });
    await run()(w.p);
    const [post] = net.calls.filter((c) => c.url.hostname === "discord.com");
    expect(post?.url.searchParams.get("thread_id")).toBeNull();
    const embed = JSON.parse(String(post?.body)).embeds[0];
    expect(embed.title).toBe("Update on: Checkout fails");
    expect(embed.url).toBe("https://discord.com/channels/G1/T1/M1");
  });

  it("a deleted Discord message is reported, not recreated", async () => {
    net.reset();
    net.routes.push(({ url }) =>
      url.hostname === "discord.com" ? { status: 404, body: { code: 10008 } } : undefined,
    );
    const w = await world("discord");
    await run()(w.p);
    expect(await kinds(w.threadId)).toContain("update_failed");
  });
});
