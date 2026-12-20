import { PRIORITY_NAMES, type Priority, TICKET_TYPE_LABELS } from "@triagefox/shared";
import { type FetchLike, ProviderError } from "./http";
import { type ChatTicket, chatTicketLabel } from "./slack";

/**
 * A Discord channel webhook address. Only Discord's own hosts are accepted (the worker posts to it, so
 * anything else would be a way to make our server call an arbitrary address). Returned in one canonical
 * form, or null.
 */
export function parseDiscordWebhookUrl(raw: string): string | null {
  const m =
    /^https:\/\/(?:(?:ptb|canary)\.)?(?:discord|discordapp)\.com\/api(?:\/v\d+)?\/webhooks\/(\d{15,25})\/([A-Za-z0-9_-]{30,100})\/?$/.exec(
      raw.trim(),
    );
  return m ? `https://discord.com/api/webhooks/${m[1]}/${m[2]}` : null;
}

export type DiscordChannelType = "forum" | "text";

/** Discord's JSON error codes we react to. */
const UNKNOWN_WEBHOOK = 10015;
const UNKNOWN_CHANNEL = 10003;
const UNKNOWN_MESSAGE = 10008;
const FORUM_NEEDS_THREAD = 220001;
const NOT_A_FORUM = 220003;

export function classifyDiscord(status: number, body: string, retryAfterHeader?: number) {
  let data: { code?: number; retry_after?: number; message?: string } = {};
  try {
    data = JSON.parse(body);
  } catch {
    /* not JSON */
  }
  if (status === 429) {
    const wait = data.retry_after ?? retryAfterHeader ?? 5;
    return new ProviderError("discord", "rate_limited", "discord rate limit", 429, Math.ceil(wait));
  }
  // A deleted webhook is access taken away; a deleted message or post is a gone ticket.
  if (data.code === UNKNOWN_WEBHOOK || status === 401 || status === 403)
    return new ProviderError("discord", "auth", "discord webhook was removed", status);
  if (status === 404 || data.code === UNKNOWN_CHANNEL || data.code === UNKNOWN_MESSAGE)
    return new ProviderError("discord", "not_found", "discord message or post is gone", status);
  if (data.code === FORUM_NEEDS_THREAD || data.code === NOT_A_FORUM)
    return new ProviderError("discord", "invalid", "discord channel type mismatch", status);
  if (status >= 500)
    return new ProviderError("discord", "unavailable", `discord ${status}`, status);
  return new ProviderError("discord", "invalid", `discord responded ${status}`, status);
}

export interface DiscordMessage {
  id: string;
  /** For a forum post this is the post (thread) id. */
  channelId: string;
}

export interface DiscordFile {
  name: string;
  bytes: Uint8Array;
}

/** Never let a ticket ping anyone, whatever the text says. */
const NO_MENTIONS = { parse: [] as string[] };

export class DiscordWebhook {
  private readonly fetch: FetchLike;
  constructor(
    private readonly url: string,
    fetchImpl?: FetchLike,
  ) {
    if (parseDiscordWebhookUrl(url) !== url) throw new Error("not a Discord webhook address");
    this.fetch = fetchImpl ?? fetch;
  }

  private async send<T>(path: string, init: RequestInit, query: Record<string, string> = {}) {
    const u = new URL(this.url + path);
    for (const [k, v] of Object.entries(query)) u.searchParams.set(k, v);
    let res: Response;
    try {
      res = await this.fetch(u.toString(), { ...init, signal: AbortSignal.timeout(30_000) });
    } catch (err) {
      throw new ProviderError(
        "discord",
        "unavailable",
        `discord unreachable: ${(err as Error).message}`,
      );
    }
    const text = await res.text();
    if (!res.ok) {
      const retry = Number(res.headers.get("retry-after"));
      throw classifyDiscord(res.status, text, retry > 0 ? retry : undefined);
    }
    return (text ? JSON.parse(text) : undefined) as T;
  }

  /** The webhook's own details: which server and channel it posts to. */
  async info() {
    const r = await this.send<{ name: string; guild_id?: string; channel_id: string }>("", {
      method: "GET",
    });
    return { name: r.name, guildId: r.guild_id ?? "", channelId: r.channel_id };
  }

  /**
   * Posts a message. `threadName` opens a new forum post; `threadId` posts inside one. Files go as a
   * multipart body.
   */
  async post(
    payload: Record<string, unknown>,
    opts: { threadName?: string; threadId?: string; files?: DiscordFile[] } = {},
  ): Promise<DiscordMessage> {
    const json = {
      ...payload,
      allowed_mentions: NO_MENTIONS,
      ...(opts.threadName ? { thread_name: opts.threadName.slice(0, 100) } : {}),
    };
    const query: Record<string, string> = { wait: "true" };
    if (opts.threadId) query.thread_id = opts.threadId;
    let init: RequestInit;
    if (opts.files?.length) {
      const form = new FormData();
      form.set(
        "payload_json",
        JSON.stringify({
          ...json,
          attachments: opts.files.map((f, i) => ({ id: i, filename: f.name })),
        }),
      );
      opts.files.forEach((f, i) => {
        form.set(`files[${i}]`, new Blob([f.bytes as Uint8Array<ArrayBuffer>]), f.name);
      });
      init = { method: "POST", body: form };
    } else {
      init = {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(json),
      };
    }
    const r = await this.send<{ id: string; channel_id: string }>("", init, query);
    return { id: r.id, channelId: r.channel_id };
  }

  async edit(messageId: string, payload: Record<string, unknown>, threadId?: string) {
    await this.send(
      `/messages/${encodeURIComponent(messageId)}`,
      {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ ...payload, allowed_mentions: NO_MENTIONS }),
      },
      threadId ? { thread_id: threadId } : {},
    );
  }
}

/** External id: the channel (or forum post) and the message. */
export const discordExternalId = (m: DiscordMessage) => `${m.channelId}/${m.id}`;
export function parseDiscordExternalId(id: string) {
  const [channelId = "", messageId = ""] = id.split("/");
  return { channelId, messageId };
}
export const discordMessageUrl = (guildId: string, channelId: string, messageId: string) =>
  `https://discord.com/channels/${guildId}/${channelId}/${messageId}`;

const PRIORITY_COLOR: Record<Priority, number> = {
  5: 0xd73a4a,
  4: 0xf08c00,
  3: 0xfbca04,
  2: 0x3b82f6,
  1: 0x0e8a16,
};

/** The forum post name: `[P4 High · Bug] Checkout fails on Safari`. */
export const discordPostName = (t: ChatTicket) =>
  `[${chatTicketLabel(t)}] ${t.title}`.slice(0, 100);

/** A ticket as a Discord message with one embed. */
export function discordTicketPayload(t: ChatTicket, opts: { withTitle: boolean }) {
  const links = t.links.filter((l) => /^https:\/\//.test(l.url));
  const fields = [
    { name: "Priority", value: `P${t.priority} ${PRIORITY_NAMES[t.priority]}`, inline: true },
    { name: "Type", value: TICKET_TYPE_LABELS[t.type], inline: true },
    ...(t.dueDate ? [{ name: "Due", value: t.dueDate, inline: true }] : []),
    ...(links.length
      ? [
          {
            name: "Also in",
            value: links
              .map((l) => `[${l.name.replace(/[[\]]/g, "")}](${l.url})`)
              .join(" · ")
              .slice(0, 1000),
          },
        ]
      : []),
  ];
  return {
    embeds: [
      {
        ...(opts.withTitle ? { title: t.title.slice(0, 256) } : {}),
        description: t.bodyMd.slice(0, 4000),
        color: PRIORITY_COLOR[t.priority],
        fields,
      },
    ],
  };
}

/** A follow-up: in the post for forums; in a text channel, a new message that points to the original. */
export function discordReplyPayload(markdown: string, original?: { title: string; url: string }) {
  return {
    embeds: [
      {
        ...(original
          ? { title: `Update on: ${original.title}`.slice(0, 256), url: original.url }
          : {}),
        description: markdown.slice(0, 4000),
      },
    ],
  };
}
