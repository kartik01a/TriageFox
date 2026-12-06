import { createHmac } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  ChatwootClient,
  guardedFetch,
  normalizeChatwootMessage,
  normalizeChatwootUrl,
  parseChatwootHook,
  safeDownload,
  UnsafeUrlError,
  verifyChatwootSignature,
} from "./index";

const fixture = (name: string) =>
  JSON.parse(readFileSync(join(__dirname, "__fixtures__/chatwoot", `${name}.json`), "utf8"));
const hookBody = (name: string) => JSON.stringify(fixture(name).body);
const sign = (secret: string, ts: string, body: string) =>
  `sha256=${createHmac("sha256", secret).update(`${ts}.${body}`).digest("hex")}`;
const publicDns = async () => ["93.184.216.34"];

describe("Chatwoot hook signature", () => {
  const body = hookBody("hook-message-customer");
  const now = 1_800_000_000_000;
  const ts = String(now / 1000);

  it("accepts Chatwoot's sha256=HMAC(secret, timestamp.body)", () => {
    expect(
      verifyChatwootSignature({
        secret: "s3cret",
        timestamp: ts,
        signature: sign("s3cret", ts, body),
        rawBody: body,
        nowMs: now,
      }),
    ).toBe("ok");
  });

  it("refuses a wrong secret, a changed body, a missing header and an old timestamp", () => {
    const good = sign("s3cret", ts, body);
    expect(
      verifyChatwootSignature({
        secret: "other",
        timestamp: ts,
        signature: good,
        rawBody: body,
        nowMs: now,
      }),
    ).toBe("bad_signature");
    expect(
      verifyChatwootSignature({
        secret: "s3cret",
        timestamp: ts,
        signature: good,
        rawBody: `${body} `,
        nowMs: now,
      }),
    ).toBe("bad_signature");
    expect(
      verifyChatwootSignature({
        secret: "s3cret",
        timestamp: ts,
        signature: good.slice(7),
        rawBody: body,
        nowMs: now,
      }),
    ).toBe("bad_signature");
    expect(
      verifyChatwootSignature({
        secret: "s3cret",
        timestamp: null,
        signature: good,
        rawBody: body,
        nowMs: now,
      }),
    ).toBe("missing");
    expect(
      verifyChatwootSignature({
        secret: "s3cret",
        timestamp: ts,
        signature: undefined,
        rawBody: body,
        nowMs: now,
      }),
    ).toBe("missing");
    const old = String(now / 1000 - 600);
    expect(
      verifyChatwootSignature({
        secret: "s3cret",
        timestamp: old,
        signature: sign("s3cret", old, body),
        rawBody: body,
        nowMs: now,
      }),
    ).toBe("stale");
  });
});

describe("parseChatwootHook (recorded payloads)", () => {
  const parse = (name: string, deliveryId = "d-1") =>
    parseChatwootHook(hookBody(name), { connectionId: "conn-1", deliveryId });

  it("classifies customer, agent, note and status events", () => {
    expect(parse("hook-message-customer")?.kind).toBe("customer_message");
    expect(parse("hook-message-customer-file")?.kind).toBe("customer_message");
    expect(parse("hook-message-agent")?.kind).toBe("operator_message");
    expect(parse("hook-message-private-note")?.kind).toBe("ignored");
    expect(parse("hook-status-resolved")?.kind).toBe("resolved");
    expect(parse("hook-status-open")?.kind).toBe("reopened");
  });

  it("keeps ids only, never the message text", () => {
    const e = parse("hook-message-customer");
    expect(e).toMatchObject({
      accountId: 1,
      conversationId: "1",
      inboxId: 1,
      event: "message_created",
    });
    expect(JSON.stringify(e?.meta)).not.toMatch(/discount|Checkout/i);
    expect(parse("hook-status-resolved")).toMatchObject({ conversationId: "1", inboxId: 1 });
  });

  it("dedupes by delivery id, separately per connection", () => {
    const a = parseChatwootHook(hookBody("hook-message-customer"), {
      connectionId: "c1",
      deliveryId: "d",
    });
    const again = parseChatwootHook(hookBody("hook-message-customer"), {
      connectionId: "c1",
      deliveryId: "d",
    });
    const other = parseChatwootHook(hookBody("hook-message-customer"), {
      connectionId: "c2",
      deliveryId: "d",
    });
    expect(a?.dedupeKey).toBe(again?.dedupeKey);
    expect(a?.dedupeKey).not.toBe(other?.dedupeKey);
  });

  it("ignores junk and unknown events", () => {
    expect(parseChatwootHook("not json", { connectionId: "c" })).toBeNull();
    expect(
      parseChatwootHook(JSON.stringify({ event: "contact_created", id: 3 }), { connectionId: "c" })
        ?.kind,
    ).toBe("ignored");
  });
});

describe("normalizeChatwootMessage (recorded messages)", () => {
  it("maps customer, agent and note messages, splits files out and drops activity", () => {
    const out = fixture("messages").payload.flatMap(normalizeChatwootMessage);
    expect(
      out.map((m: { fingerprint: string; role: string; kind: string }) => [
        m.fingerprint,
        m.role,
        m.kind,
      ]),
    ).toEqual([
      ["1", "customer", "text"],
      ["2", "customer", "text"],
      ["2:1", "customer", "file"],
      ["3", "operator", "text"],
      ["4", "note", "text"],
    ]);
    const file = out.find((m: { kind: string }) => m.kind === "file");
    expect(file?.file).toMatchObject({ name: "shot.png", mime: "image/png" });
    expect(file?.timestamp).toBe(fixture("messages").payload[1].created_at * 1000);
  });
});

describe("ChatwootClient", () => {
  it("reads every message page, oldest first, with a link and the instance as the file host", async () => {
    const calls: string[] = [];
    const page = (ids: number[]) =>
      ids.map((id) => ({
        id,
        content: `m${id}`,
        message_type: 0,
        private: false,
        created_at: 1000 + id,
      }));
    const fetch = (async (input: string | URL | Request, init?: RequestInit) => {
      const url = new URL(String(input));
      calls.push(url.pathname + url.search);
      expect(new Headers(init?.headers).get("api_access_token")).toBe("TOKEN");
      const body = url.pathname.endsWith("/conversations/7")
        ? {
            status: "resolved",
            inbox_id: 2,
            last_activity_at: 1500,
            meta: { sender: { name: "Jane", email: "j@x.io" } },
          }
        : url.searchParams.get("before") === "21"
          ? { payload: page([1, 2]) }
          : url.searchParams.get("before") === "1"
            ? { payload: [] }
            : { payload: page([21, 22]) };
      return new Response(JSON.stringify(body), { status: 200 });
    }) as typeof globalThis.fetch;
    const c = new ChatwootClient({
      baseUrl: "https://chat.example.com",
      accountId: 3,
      accessToken: "TOKEN",
      fetch,
      resolve: publicDns,
    });
    const conv = await c.fetchConversation("7");
    expect(conv.messages.map((m) => m.fingerprint)).toEqual(["1", "2", "21", "22"]);
    expect(conv).toMatchObject({
      sourceId: "7",
      state: "resolved",
      inboxId: 2,
      updatedAt: 1_500_000,
      customer: { nickname: "Jane", email: "j@x.io" },
      url: "https://chat.example.com/app/accounts/3/conversations/7",
      fileHosts: ["chat.example.com"],
    });
    expect(calls[0]).toBe("/api/v1/accounts/3/conversations/7");
  });

  it("maps errors: 401 auth, 404 not found, a missing webhook secret is invalid", async () => {
    const respond = (status: number, body: unknown = {}) =>
      new ChatwootClient({
        baseUrl: "https://chat.example.com",
        accountId: 1,
        accessToken: "T",
        resolve: publicDns,
        fetch: (async () => new Response(JSON.stringify(body), { status })) as typeof fetch,
      });
    await expect(respond(401).profile()).rejects.toMatchObject({ kind: "auth" });
    await expect(respond(404).fetchConversation("9")).rejects.toMatchObject({ kind: "not_found" });
    await expect(
      respond(200, { payload: { webhook: { id: 4 } } }).createWebhook("https://x"),
    ).rejects.toMatchObject({ kind: "invalid" });
    await expect(respond(404).deleteWebhook(4)).resolves.toBeUndefined();
  });

  it("refuses a Chatwoot address that points into a private network", async () => {
    const c = new ChatwootClient({
      baseUrl: "https://internal.example.com",
      accountId: 1,
      accessToken: "T",
      resolve: async () => ["10.0.0.5"],
      fetch: (async () => new Response("{}")) as typeof fetch,
    });
    await expect(c.profile()).rejects.toMatchObject({ kind: "invalid" });
  });
});

describe("guardedFetch and safeDownload for Chatwoot", () => {
  const ok = (async () => new Response("{}")) as typeof fetch;

  it("blocks private hosts and plain http unless a self-host allows it", async () => {
    await expect(
      guardedFetch({ fetch: ok, resolve: async () => ["127.0.0.1"] })("https://cw.local/api"),
    ).rejects.toBeInstanceOf(UnsafeUrlError);
    await expect(
      guardedFetch({ fetch: ok, resolve: publicDns })("http://cw.example.com/api"),
    ).rejects.toBeInstanceOf(UnsafeUrlError);
    await expect(
      guardedFetch({ fetch: ok, allowPrivate: true, resolve: async () => ["10.0.0.2"] })(
        "http://chatwoot:3000/api",
      ),
    ).resolves.toBeInstanceOf(Response);
  });

  it("follows a file link from the Chatwoot host to its public storage bucket, only when allowed", async () => {
    const fetch = (async (input: string | URL | Request) => {
      const url = new URL(String(input));
      if (url.hostname === "chat.example.com")
        return new Response(null, {
          status: 302,
          headers: { location: "https://bucket.s3.amazonaws.com/f.png?sig=1" },
        });
      return new Response("png", { status: 200, headers: { "content-type": "image/png" } });
    }) as typeof globalThis.fetch;
    const url = "https://chat.example.com/rails/active_storage/blobs/redirect/x/f.png";
    const d = await safeDownload(url, {
      allowedHosts: ["chat.example.com"],
      followPublicRedirects: true,
      fetch,
      resolve: publicDns,
    });
    expect(d.contentType).toBe("image/png");
    await expect(
      safeDownload(url, { allowedHosts: ["chat.example.com"], fetch, resolve: publicDns }),
    ).rejects.toThrow(/not allowed/);
    await expect(
      safeDownload(url, {
        allowedHosts: ["chat.example.com"],
        followPublicRedirects: true,
        fetch,
        resolve: async (h) => (h === "chat.example.com" ? ["93.184.216.34"] : ["169.254.169.254"]),
      }),
    ).rejects.toThrow(/non-public/);
  });
});

describe("normalizeChatwootUrl", () => {
  it("keeps only the origin and adds https", () => {
    expect(normalizeChatwootUrl("https://app.chatwoot.com/app/accounts/3/dashboard")).toBe(
      "https://app.chatwoot.com",
    );
    expect(normalizeChatwootUrl("chat.example.com")).toBe("https://chat.example.com");
    expect(normalizeChatwootUrl("ftp://x")).toBeNull();
    expect(normalizeChatwootUrl("https://u:p@x.com")).toBeNull();
    expect(normalizeChatwootUrl("::")).toBeNull();
  });
});
