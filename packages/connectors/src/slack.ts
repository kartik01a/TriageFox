import {
  PRIORITY_NAMES,
  type Priority,
  TICKET_TYPE_LABELS,
  type TicketType,
} from "@triagefox/shared";
import { type FetchLike, ProviderError } from "./http";

const API = "https://slack.com/api";

/**
 * Post, reply, edit and upload; find channels; join a public channel so files can be shared there.
 * No reading of messages (ADR 0020).
 */
export const SLACK_SCOPES = "chat:write,channels:join,channels:read,groups:read,files:write";

export function slackAuthorizeUrl(opts: { clientId: string; redirectUri: string; state: string }) {
  const url = new URL("https://slack.com/oauth/v2/authorize");
  url.search = new URLSearchParams({
    client_id: opts.clientId,
    scope: SLACK_SCOPES,
    redirect_uri: opts.redirectUri,
    state: opts.state,
  }).toString();
  return url.toString();
}

const AUTH_ERRORS = new Set([
  "invalid_auth",
  "not_authed",
  "account_inactive",
  "token_revoked",
  "token_expired",
  "no_permission",
  "missing_scope",
  "team_access_not_granted",
  "ekm_access_denied",
]);
const GONE_ERRORS = new Set([
  "channel_not_found",
  "not_in_channel",
  "is_archived",
  "message_not_found",
  "thread_not_found",
  "cant_update_message",
]);
const BUSY_ERRORS = new Set([
  "ratelimited",
  "internal_error",
  "fatal_error",
  "service_unavailable",
  "request_timeout",
]);

/** Slack answers 200 with `{ ok: false, error }` for most failures: map its error name to our kinds. */
export function classifySlack(error: string, status = 200, retryAfter?: number): ProviderError {
  if (status === 429 || error === "ratelimited")
    return new ProviderError("slack", "rate_limited", "slack rate limit", status, retryAfter ?? 30);
  if (AUTH_ERRORS.has(error))
    return new ProviderError("slack", "auth", `slack refused: ${error}`, status);
  if (GONE_ERRORS.has(error))
    return new ProviderError("slack", "not_found", `slack: ${error}`, status);
  if (BUSY_ERRORS.has(error) || status >= 500)
    return new ProviderError("slack", "unavailable", `slack: ${error}`, status);
  return new ProviderError("slack", "invalid", `slack: ${error}`, status);
}

type SlackBody = { ok: boolean; error?: string } & Record<string, unknown>;

async function slackCall<T>(
  fetchImpl: FetchLike,
  method: string,
  opts: { token?: string; json?: unknown; form?: Record<string, string> },
): Promise<T> {
  const headers: Record<string, string> = {};
  if (opts.token) headers.authorization = `Bearer ${opts.token}`;
  let body: string | undefined;
  if (opts.json !== undefined) {
    headers["content-type"] = "application/json; charset=utf-8";
    body = JSON.stringify(opts.json);
  } else if (opts.form) {
    headers["content-type"] = "application/x-www-form-urlencoded";
    body = new URLSearchParams(opts.form).toString();
  }
  let res: Response;
  try {
    res = await fetchImpl(`${API}/${method}`, {
      method: "POST",
      headers,
      body,
      signal: AbortSignal.timeout(15_000),
    });
  } catch (err) {
    throw new ProviderError(
      "slack",
      "unavailable",
      `slack is unreachable: ${(err as Error).message}`,
    );
  }
  const retry = Number(res.headers.get("retry-after"));
  const text = await res.text();
  let data: SlackBody;
  try {
    data = JSON.parse(text) as SlackBody;
  } catch {
    throw classifySlack("not_json", res.status, retry > 0 ? retry : undefined);
  }
  if (!res.ok || !data.ok)
    throw classifySlack(
      data.error ?? `http_${res.status}`,
      res.status,
      retry > 0 ? retry : undefined,
    );
  return data as T;
}

export interface SlackInstall {
  botToken: string;
  teamId: string;
  teamName: string;
  botUserId: string;
}

/** Exchanges the one-time code for the bot token. Bot tokens do not expire (no token rotation). */
export async function exchangeSlackCode(opts: {
  clientId: string;
  clientSecret: string;
  code: string;
  redirectUri: string;
  fetch?: FetchLike;
}): Promise<SlackInstall> {
  try {
    const r = await slackCall<{
      access_token: string;
      bot_user_id: string;
      team?: { id: string; name: string };
    }>(opts.fetch ?? fetch, "oauth.v2.access", {
      form: {
        client_id: opts.clientId,
        client_secret: opts.clientSecret,
        code: opts.code,
        redirect_uri: opts.redirectUri,
      },
    });
    if (!r.access_token?.startsWith("xoxb-"))
      throw new ProviderError("slack", "invalid", "slack did not return a bot token");
    return {
      botToken: r.access_token,
      teamId: r.team?.id ?? "",
      teamName: r.team?.name ?? "Slack",
      botUserId: r.bot_user_id,
    };
  } catch (err) {
    // A spent or wrong code is a refused grant, not a broken connection.
    if (err instanceof ProviderError && err.kind === "invalid")
      throw new ProviderError("slack", "auth", "slack refused the code", err.status);
    throw err;
  }
}

export interface SlackChannel {
  id: string;
  name: string;
  isPrivate: boolean;
  isMember: boolean;
}

export interface SlackFile {
  name: string;
  bytes: Uint8Array;
}

export class SlackClient {
  private readonly fetch: FetchLike;
  constructor(private readonly opts: { token: string; fetch?: FetchLike }) {
    this.fetch = opts.fetch ?? fetch;
  }

  private call<T>(method: string, json?: unknown, form?: Record<string, string>) {
    return slackCall<T>(this.fetch, method, { token: this.opts.token, json, form });
  }

  async authTest() {
    const r = await this.call<{ team: string; team_id: string; user_id: string }>("auth.test");
    return { teamName: r.team, teamId: r.team_id, botUserId: r.user_id };
  }

  async revoke() {
    await this.call("auth.revoke");
  }

  /** Public channels, and private ones the bot has been invited to (all Slack lets it see). */
  async listChannels(): Promise<SlackChannel[]> {
    const out: SlackChannel[] = [];
    let cursor = "";
    for (let page = 0; page < 20; page++) {
      const r = await this.call<{
        channels: { id: string; name: string; is_private: boolean; is_member: boolean }[];
        response_metadata?: { next_cursor?: string };
      }>("conversations.list", undefined, {
        types: "public_channel,private_channel",
        exclude_archived: "true",
        limit: "200",
        ...(cursor ? { cursor } : {}),
      });
      for (const c of r.channels)
        out.push({ id: c.id, name: c.name, isPrivate: c.is_private, isMember: c.is_member });
      cursor = r.response_metadata?.next_cursor ?? "";
      if (!cursor) break;
    }
    return out.sort((a, b) => a.name.localeCompare(b.name));
  }

  /** Joins a public channel (needed to share files there). Private channels need an invite instead. */
  async join(channelId: string) {
    await this.call("conversations.join", { channel: channelId });
  }

  async post(channel: string, message: SlackMessage, threadTs?: string) {
    const r = await this.call<{ channel: string; ts: string }>("chat.postMessage", {
      channel,
      ...message,
      ...(threadTs ? { thread_ts: threadTs } : {}),
      unfurl_links: false,
      unfurl_media: false,
    });
    return { channel: r.channel, ts: r.ts };
  }

  async update(channel: string, ts: string, message: SlackMessage) {
    await this.call("chat.update", { channel, ts, ...message });
  }

  async permalink(channel: string, ts: string) {
    const r = await this.call<{ permalink: string }>("chat.getPermalink", undefined, {
      channel,
      message_ts: ts,
    });
    return r.permalink;
  }

  /** Slack's upload flow: ask for an upload address, send the bytes there, then share into the thread. */
  async uploadToThread(channel: string, threadTs: string, files: SlackFile[]) {
    if (!files.length) return;
    const ids: { id: string; title: string }[] = [];
    for (const f of files) {
      const r = await this.call<{ upload_url: string; file_id: string }>(
        "files.getUploadURLExternal",
        undefined,
        { filename: f.name, length: String(f.bytes.byteLength) },
      );
      // Only ever post to Slack's own upload host.
      if (new URL(r.upload_url).hostname !== "files.slack.com")
        throw new ProviderError("slack", "invalid", "unexpected slack upload address");
      const res = await this.fetch(r.upload_url, {
        method: "POST",
        body: new Blob([f.bytes as Uint8Array<ArrayBuffer>]),
        signal: AbortSignal.timeout(60_000),
      });
      if (!res.ok) throw classifySlack(`upload_${res.status}`, res.status);
      ids.push({ id: r.file_id, title: f.name });
    }
    await this.call("files.completeUploadExternal", {
      files: ids,
      channel_id: channel,
      thread_ts: threadTs,
    });
  }
}

/** External id of a Slack ticket: the channel and the message timestamp. */
export const slackExternalId = (channel: string, ts: string) => `${channel}/${ts}`;
export function parseSlackExternalId(id: string) {
  const [channel = "", ts = ""] = id.split("/");
  return { channel, ts };
}

export interface SlackMessage {
  /** Notification and fallback text. */
  text: string;
  blocks: unknown[];
}

/**
 * Stops text the AI wrote (or the customer said) from pinging people: Slack turns `<!channel>`,
 * `<!here>`, `<@U…>` and `<#C…>` into mentions even inside our messages.
 */
export function slackSafe(s: string) {
  return s.replace(/<([!@#])/g, "<​$1");
}
const mrkdwnEscape = (s: string) =>
  slackSafe(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

const PRIORITY_DOT: Record<Priority, string> = {
  5: "🔴",
  4: "🟠",
  3: "🟡",
  2: "🔵",
  1: "🟢",
};

export interface ChatTicket {
  title: string;
  bodyMd: string;
  type: TicketType;
  priority: Priority;
  dueDate: string | null;
  /** The same ticket in the other connected tools. */
  links: { name: string; url: string }[];
}

/** The one-line label used in notifications and Discord post names: `[P4 High · Bug] Title`. */
export function chatTicketLabel(t: Pick<ChatTicket, "priority" | "type">) {
  return `P${t.priority} ${PRIORITY_NAMES[t.priority]} · ${TICKET_TYPE_LABELS[t.type]}`;
}

/** A ticket as a Slack message: title, priority and type, due date, the description, links elsewhere. */
export function slackTicketMessage(t: ChatTicket): SlackMessage {
  const meta = [
    `${PRIORITY_DOT[t.priority]} *P${t.priority} ${PRIORITY_NAMES[t.priority]}*`,
    TICKET_TYPE_LABELS[t.type],
    ...(t.dueDate ? [`Due ${t.dueDate}`] : []),
  ].join("  ·  ");
  const blocks: unknown[] = [
    { type: "header", text: { type: "plain_text", text: t.title.slice(0, 150), emoji: false } },
    { type: "context", elements: [{ type: "mrkdwn", text: meta }] },
    // Slack's markdown block takes ordinary Markdown (up to 12,000 characters per message).
    { type: "markdown", text: slackSafe(t.bodyMd).slice(0, 10_000) },
  ];
  const links = t.links.filter((l) => /^https:\/\/[^|>\s]+$/.test(l.url));
  if (links.length)
    blocks.push({
      type: "context",
      elements: [
        {
          type: "mrkdwn",
          text: `Also in ${links.map((l) => `<${l.url}|${mrkdwnEscape(l.name)}>`).join(" · ")}`,
        },
      ],
    });
  return {
    text: slackSafe(`[${chatTicketLabel(t)}] ${t.title}`).slice(0, 300),
    blocks,
  };
}

/** A follow-up in the ticket's thread. */
export function slackReplyMessage(markdown: string): SlackMessage {
  const text = slackSafe(markdown).slice(0, 10_000);
  return { text: text.slice(0, 300), blocks: [{ type: "markdown", text }] };
}
