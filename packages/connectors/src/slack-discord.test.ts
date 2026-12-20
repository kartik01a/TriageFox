import { describe, expect, it } from "vitest";
import {
  type ChatTicket,
  classifyDiscord,
  classifySlack,
  DiscordWebhook,
  discordPostName,
  discordTicketPayload,
  exchangeSlackCode,
  ProviderError,
  parseDiscordExternalId,
  parseDiscordWebhookUrl,
  parseSlackExternalId,
  SlackClient,
  slackAuthorizeUrl,
  slackExternalId,
  slackReplyMessage,
  slackTicketMessage,
} from "./index";

type Handler = (
  url: URL,
  init: RequestInit,
) => { status?: number; body?: unknown; headers?: Record<string, string> };

function fakeFetch(handler: Handler) {
  const calls: { url: URL; init: RequestInit }[] = [];
  const fn = (async (input: string | URL | Request, init: RequestInit = {}) => {
    const url = new URL(String(input));
    calls.push({ url, init });
    const r = handler(url, init);
    return new Response(r.body === undefined ? "" : JSON.stringify(r.body), {
      status: r.status ?? 200,
      headers: r.headers,
    });
  }) as typeof fetch;
  return { fn, calls };
}

const ticket: ChatTicket = {
  title: "Checkout fails on Safari",
  bodyMd: "## Summary\nCannot pay. <!channel> look <@U123>\n\n---\nReported by 2 customers",
  type: "bug",
  priority: 4,
  dueDate: "2026-12-24",
  links: [
    { name: "Jira TF-7", url: "https://x.atlassian.net/browse/TF-7" },
    { name: "Evil", url: "javascript:alert(1)" },
  ],
};
const HOOK = `https://discord.com/api/webhooks/123456789012345678/${"a".repeat(68)}`;

describe("Slack", () => {
  it("asks only for the scopes it needs, with our state", () => {
    const u = new URL(
      slackAuthorizeUrl({ clientId: "C", redirectUri: "https://t/cb", state: "S" }),
    );
    expect(u.origin + u.pathname).toBe("https://slack.com/oauth/v2/authorize");
    expect(u.searchParams.get("scope")).toBe(
      "chat:write,channels:join,channels:read,groups:read,files:write",
    );
    expect(u.searchParams.get("state")).toBe("S");
  });

  it("maps Slack's error names to our kinds", () => {
    expect(classifySlack("token_revoked").kind).toBe("auth");
    expect(classifySlack("invalid_auth").kind).toBe("auth");
    expect(classifySlack("channel_not_found").kind).toBe("not_found");
    expect(classifySlack("not_in_channel").kind).toBe("not_found");
    expect(classifySlack("is_archived").kind).toBe("not_found");
    const busy = classifySlack("ratelimited", 429, 12);
    expect(busy.kind).toBe("rate_limited");
    expect(busy.retryAfterSec).toBe(12);
    expect(classifySlack("internal_error").kind).toBe("unavailable");
    expect(classifySlack("invalid_blocks").kind).toBe("invalid");
  });

  it("keeps only a bot token from the code exchange; a refused code is a refused grant", async () => {
    const ok = fakeFetch(() => ({
      body: {
        ok: true,
        access_token: "xoxb-1",
        bot_user_id: "B1",
        team: { id: "T", name: "Acme" },
      },
    }));
    const install = await exchangeSlackCode({
      clientId: "C",
      clientSecret: "S",
      code: "code",
      redirectUri: "https://t/cb",
      fetch: ok.fn,
    });
    expect(install).toEqual({ botToken: "xoxb-1", teamId: "T", teamName: "Acme", botUserId: "B1" });
    expect(String(ok.calls[0]?.init.body)).toContain("client_secret=S");

    const user = fakeFetch(() => ({ body: { ok: true, access_token: "xoxp-user" } }));
    await expect(
      exchangeSlackCode({
        clientId: "C",
        clientSecret: "S",
        code: "c",
        redirectUri: "r",
        fetch: user.fn,
      }),
    ).rejects.toMatchObject({ kind: "auth" });
    const bad = fakeFetch(() => ({ body: { ok: false, error: "invalid_code" } }));
    await expect(
      exchangeSlackCode({
        clientId: "C",
        clientSecret: "S",
        code: "c",
        redirectUri: "r",
        fetch: bad.fn,
      }),
    ).rejects.toMatchObject({ kind: "auth" });
  });

  it("treats ok:false as an error even with HTTP 200", async () => {
    const f = fakeFetch(() => ({ body: { ok: false, error: "not_in_channel" } }));
    const client = new SlackClient({ token: "xoxb-1", fetch: f.fn });
    await expect(client.post("C1", slackReplyMessage("hi"))).rejects.toBeInstanceOf(ProviderError);
    expect(f.calls[0]?.init.headers).toMatchObject({ authorization: "Bearer xoxb-1" });
  });

  it("lists channels across pages", async () => {
    const f = fakeFetch((_u, init) => {
      const page = String(init.body).includes("cursor=next") ? 2 : 1;
      return {
        body: {
          ok: true,
          channels:
            page === 1
              ? [{ id: "C2", name: "zeta", is_private: false, is_member: false }]
              : [{ id: "G1", name: "alpha", is_private: true, is_member: true }],
          response_metadata: { next_cursor: page === 1 ? "next" : "" },
        },
      };
    });
    const channels = await new SlackClient({ token: "t", fetch: f.fn }).listChannels();
    expect(channels.map((c) => c.name)).toEqual(["alpha", "zeta"]);
  });

  it("uploads files only to Slack's own upload host, then shares them in the thread", async () => {
    const good = fakeFetch((url) => {
      if (url.pathname.endsWith("files.getUploadURLExternal"))
        return {
          body: { ok: true, upload_url: "https://files.slack.com/upload/v1/x", file_id: "F1" },
        };
      if (url.hostname === "files.slack.com") return { body: "OK" };
      return { body: { ok: true } };
    });
    await new SlackClient({ token: "t", fetch: good.fn }).uploadToThread("C1", "1.2", [
      { name: "shot.png", bytes: new Uint8Array([1, 2, 3]) },
    ]);
    const complete = good.calls.find((c) =>
      c.url.pathname.endsWith("files.completeUploadExternal"),
    );
    expect(JSON.parse(String(complete?.init.body))).toEqual({
      files: [{ id: "F1", title: "shot.png" }],
      channel_id: "C1",
      thread_ts: "1.2",
    });

    const evil = fakeFetch(() => ({
      body: { ok: true, upload_url: "https://evil.example/x", file_id: "F1" },
    }));
    await expect(
      new SlackClient({ token: "t", fetch: evil.fn }).uploadToThread("C1", "1.2", [
        { name: "a", bytes: new Uint8Array([1]) },
      ]),
    ).rejects.toThrow(/upload address/);
    expect(evil.calls.some((c) => c.url.hostname === "evil.example")).toBe(false);
  });

  it("draws a ticket that can never ping the channel or link a script", () => {
    const m = slackTicketMessage(ticket);
    const all = JSON.stringify(m);
    expect(all).not.toContain("<!channel>");
    expect(all).not.toContain("<@U123>");
    expect(all).not.toContain("javascript:");
    expect(m.text).toBe("[P4 High · Bug] Checkout fails on Safari");
    expect(all).toContain("Due 2026-12-24");
    expect(all).toContain("<https://x.atlassian.net/browse/TF-7|Jira TF-7>");
    expect(m.blocks[0]).toEqual({
      type: "header",
      text: { type: "plain_text", text: "Checkout fails on Safari", emoji: false },
    });
  });

  it("round-trips external ids", () => {
    expect(parseSlackExternalId(slackExternalId("C1", "1700000000.0001"))).toEqual({
      channel: "C1",
      ts: "1700000000.0001",
    });
  });
});

describe("Discord", () => {
  it("accepts only Discord webhook addresses, in one canonical form", () => {
    const id = "123456789012345678";
    const tok = "a".repeat(68);
    expect(parseDiscordWebhookUrl(HOOK)).toBe(HOOK);
    expect(parseDiscordWebhookUrl(` https://discordapp.com/api/webhooks/${id}/${tok} `)).toBe(HOOK);
    expect(parseDiscordWebhookUrl(`https://ptb.discord.com/api/v10/webhooks/${id}/${tok}`)).toBe(
      HOOK,
    );
    for (const bad of [
      `http://discord.com/api/webhooks/${id}/${tok}`,
      `https://discord.com.evil.example/api/webhooks/${id}/${tok}`,
      `https://evil.example/api/webhooks/${id}/${tok}`,
      `https://discord.com/api/webhooks/${id}/${tok}?x=1`,
      `https://discord.com/api/webhooks/${id}`,
      `https://user@discord.com/api/webhooks/${id}/${tok}`,
    ])
      expect(parseDiscordWebhookUrl(bad), bad).toBeNull();
    expect(() => new DiscordWebhook("https://evil.example/x")).toThrow();
  });

  it("maps Discord errors: removed webhook is revoked access, a deleted message is gone", () => {
    expect(classifyDiscord(404, JSON.stringify({ code: 10015 })).kind).toBe("auth");
    expect(classifyDiscord(404, JSON.stringify({ code: 10008 })).kind).toBe("not_found");
    expect(classifyDiscord(400, JSON.stringify({ code: 220001 })).kind).toBe("invalid");
    const busy = classifyDiscord(429, JSON.stringify({ retry_after: 1.5 }));
    expect(busy.kind).toBe("rate_limited");
    expect(busy.retryAfterSec).toBe(2);
    expect(classifyDiscord(502, "").kind).toBe("unavailable");
  });

  it("opens a forum post with a name, never allows mentions, and waits for the message id", async () => {
    const f = fakeFetch(() => ({ body: { id: "M1", channel_id: "T1" } }));
    const hook = new DiscordWebhook(HOOK, f.fn);
    const msg = await hook.post(discordTicketPayload(ticket, { withTitle: false }), {
      threadName: discordPostName(ticket),
    });
    expect(msg).toEqual({ id: "M1", channelId: "T1" });
    expect(f.calls[0]?.url.searchParams.get("wait")).toBe("true");
    const body = JSON.parse(String(f.calls[0]?.init.body));
    expect(body.thread_name).toBe("[P4 High · Bug] Checkout fails on Safari");
    expect(body.allowed_mentions).toEqual({ parse: [] });
    expect(JSON.stringify(body)).not.toContain("javascript:");

    await hook.edit("M1", { content: "x" }, "T1");
    expect(f.calls[1]?.init.method).toBe("PATCH");
    expect(f.calls[1]?.url.pathname).toMatch(/\/messages\/M1$/);
    expect(f.calls[1]?.url.searchParams.get("thread_id")).toBe("T1");
  });

  it("sends files as multipart with the message", async () => {
    const f = fakeFetch(() => ({ body: { id: "M2", channel_id: "T1" } }));
    await new DiscordWebhook(HOOK, f.fn).post(
      { content: "" },
      { threadId: "T1", files: [{ name: "shot.png", bytes: new Uint8Array([1]) }] },
    );
    const form = f.calls[0]?.init.body as FormData;
    expect(form.get("files[0]")).toBeInstanceOf(Blob);
    expect(JSON.parse(String(form.get("payload_json"))).attachments).toEqual([
      { id: 0, filename: "shot.png" },
    ]);
    expect(f.calls[0]?.url.searchParams.get("thread_id")).toBe("T1");
  });

  it("round-trips external ids", () => {
    expect(parseDiscordExternalId("T1/M1")).toEqual({ channelId: "T1", messageId: "M1" });
  });
});
