import { type FetchLike, ProviderError, requestJson } from "./http";
import type { ChatConversation, ChatMessage } from "./source";
import { guardedFetch, type Resolver } from "./ssrf";

/**
 * Chatwoot REST client (docs/integrations/chatwoot.md). Authenticated with a user's access token; every
 * call goes to the customer's own Chatwoot address through `guardedFetch` (SSRF).
 */
export interface ChatwootOptions {
  /** e.g. https://app.chatwoot.com, from `normalizeChatwootUrl`. */
  baseUrl: string;
  accountId: number;
  accessToken: string;
  /** Self-host only: allow a Chatwoot on a private network (and plain http). */
  allowPrivate?: boolean;
  fetch?: FetchLike;
  resolve?: Resolver;
}

export interface ChatwootConversation extends ChatConversation {
  inboxId: number | null;
}

export interface ChatwootConversationRef {
  sourceId: string;
  /** Milliseconds. */
  updatedAt: number;
  state: "open" | "resolved";
  inboxId: number | null;
}

/** `https://chat.example.com/app/accounts/3/…` → `https://chat.example.com`; null when not an address. */
export function normalizeChatwootUrl(raw: string): string | null {
  let url: URL;
  try {
    url = new URL(raw.trim().includes("://") ? raw.trim() : `https://${raw.trim()}`);
  } catch {
    return null;
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") return null;
  if (url.username || url.password) return null;
  return url.origin;
}

export const chatwootConversationUrl = (baseUrl: string, accountId: number, id: string) =>
  `${baseUrl}/app/accounts/${accountId}/conversations/${encodeURIComponent(id)}`;

const MAX_MESSAGES = 2000;
const MAX_PAGES = 100;

interface RawAttachment {
  id?: number;
  file_type?: string;
  extension?: string | null;
  data_url?: string;
  file_size?: number;
}
interface RawMessage {
  id?: number;
  content?: string | null;
  message_type?: number;
  private?: boolean;
  created_at?: number;
  attachments?: RawAttachment[];
}

const MIME: Record<string, string> = {
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  gif: "image/gif",
  webp: "image/webp",
  mp3: "audio/mpeg",
  ogg: "audio/ogg",
  oga: "audio/ogg",
  opus: "audio/ogg",
  m4a: "audio/mp4",
  wav: "audio/wav",
  webm: "audio/webm",
  mp4: "video/mp4",
  pdf: "application/pdf",
  txt: "text/plain",
  csv: "text/csv",
  json: "application/json",
};

function fileName(a: RawAttachment): string {
  try {
    const last = new URL(a.data_url ?? "").pathname.split("/").pop();
    if (last) return decodeURIComponent(last);
  } catch {
    // fall through to a generic name
  }
  return `${a.file_type ?? "file"}-${a.id ?? "attachment"}${a.extension ? `.${a.extension}` : ""}`;
}

function mimeOf(a: RawAttachment, name: string): string {
  const ext = (a.extension ?? name.split(".").pop() ?? "").toLowerCase();
  if (MIME[ext]) {
    // Chatwoot marks voice notes as audio even when the container is webm.
    if (ext === "webm" && a.file_type === "video") return "video/webm";
    return MIME[ext] as string;
  }
  if (a.file_type === "image") return "image/png";
  if (a.file_type === "audio") return "audio/mpeg";
  return "application/octet-stream";
}

/**
 * One Chatwoot message → our messages: its text (if any), then one entry per attachment. Agent notes are
 * `note`; activity and template messages are dropped. Ids stay stable: `<id>` and `<id>:<attachment id>`.
 */
export function normalizeChatwootMessage(m: RawMessage): ChatMessage[] {
  if (typeof m.id !== "number" || typeof m.created_at !== "number") return [];
  const role =
    m.message_type === 0
      ? "customer"
      : m.message_type === 1
        ? m.private
          ? "note"
          : "operator"
        : null;
  if (!role) return [];
  const timestamp = m.created_at * 1000;
  const out: ChatMessage[] = [];
  if (typeof m.content === "string" && m.content.trim())
    out.push({ fingerprint: String(m.id), timestamp, role, kind: "text", text: m.content });
  for (const a of m.attachments ?? []) {
    if (typeof a.data_url !== "string" || !a.data_url) continue;
    const name = fileName(a);
    out.push({
      fingerprint: `${m.id}:${a.id ?? out.length}`,
      timestamp,
      role,
      kind: "file",
      file: { name, url: a.data_url, mime: mimeOf(a, name) },
    });
  }
  return out;
}

export class ChatwootClient {
  private readonly base: string;
  private readonly fetch: FetchLike;
  constructor(private readonly opts: ChatwootOptions) {
    this.base = `${opts.baseUrl}/api/v1`;
    this.fetch = guardedFetch({
      allowPrivate: opts.allowPrivate,
      fetch: opts.fetch,
      resolve: opts.resolve,
    });
  }

  private call<T>(path: string, init: RequestInit = {}) {
    return requestJson<T>("chatwoot", this.fetch, `${this.base}${path}`, {
      ...init,
      headers: {
        api_access_token: this.opts.accessToken,
        accept: "application/json",
        ...(init.body ? { "content-type": "application/json" } : {}),
      },
    });
  }

  private account(path: string) {
    return `/accounts/${this.opts.accountId}${path}`;
  }

  /** Who the token belongs to, and their role in our account (null when not a member). */
  async profile(): Promise<{
    userId: number;
    name: string;
    accountName: string | null;
    role: string | null;
  }> {
    const p = await this.call<{
      id: number;
      name?: string;
      accounts?: { id: number; name?: string; role?: string }[];
    }>("/profile");
    const acc = p.accounts?.find((a) => a.id === this.opts.accountId);
    return {
      userId: p.id,
      name: p.name ?? "",
      accountName: acc?.name ?? null,
      role: acc?.role ?? null,
    };
  }

  async inboxes(): Promise<{ id: number; name: string; channelType: string }[]> {
    const r = await this.call<{ payload?: { id: number; name?: string; channel_type?: string }[] }>(
      this.account("/inboxes"),
    );
    return (r.payload ?? []).map((i) => ({
      id: i.id,
      name: i.name ?? `Inbox ${i.id}`,
      channelType: i.channel_type ?? "",
    }));
  }

  /** Creates our webhook; Chatwoot returns its signing secret. Needs the Administrator role. */
  async createWebhook(url: string): Promise<{ id: number; secret: string }> {
    const r = await this.call<{ payload?: { webhook?: { id?: number; secret?: string } } }>(
      this.account("/webhooks"),
      {
        method: "POST",
        body: JSON.stringify({
          webhook: {
            name: "TriageFox",
            url,
            subscriptions: ["message_created", "conversation_status_changed"],
          },
        }),
      },
    );
    const w = r.payload?.webhook;
    if (!w?.id || !w.secret)
      throw new ProviderError(
        "chatwoot",
        "invalid",
        "Chatwoot did not return a webhook secret. Chatwoot 4.11 or newer is required.",
      );
    return { id: w.id, secret: w.secret };
  }

  async deleteWebhook(id: number): Promise<void> {
    try {
      await this.call(this.account(`/webhooks/${id}`), { method: "DELETE" });
    } catch (err) {
      if (!(err instanceof ProviderError && err.kind === "not_found")) throw err;
    }
  }

  /** One page of recently active conversations, newest activity first. Empty page = no more. */
  async listConversations(page: number): Promise<ChatwootConversationRef[]> {
    const r = await this.call<{
      data?: {
        payload?: { id: number; status?: string; last_activity_at?: number; inbox_id?: number }[];
      };
    }>(this.account(`/conversations?status=all&sort_by=last_activity_at_desc&page=${page}`));
    return (r.data?.payload ?? []).map((c) => ({
      sourceId: String(c.id),
      updatedAt: (c.last_activity_at ?? 0) * 1000,
      state: c.status === "resolved" ? "resolved" : "open",
      inboxId: c.inbox_id ?? null,
    }));
  }

  /** The full conversation: details plus every message page, oldest first. Held in memory only. */
  async fetchConversation(conversationId: string): Promise<ChatwootConversation> {
    const id = encodeURIComponent(conversationId);
    const conv = await this.call<{
      status?: string;
      inbox_id?: number;
      last_activity_at?: number;
      meta?: { sender?: { name?: string; email?: string | null } };
    }>(this.account(`/conversations/${id}`));

    const byId = new Map<string, ChatMessage>();
    let before: number | undefined;
    for (let page = 0; page < MAX_PAGES && byId.size < MAX_MESSAGES; page++) {
      const q = before ? `?before=${before}` : "";
      const r = await this.call<{ payload?: RawMessage[] }>(
        this.account(`/conversations/${id}/messages${q}`),
      );
      const raw = r.payload ?? [];
      if (raw.length === 0) break;
      for (const m of raw) for (const n of normalizeChatwootMessage(m)) byId.set(n.fingerprint, n);
      const oldest = Math.min(...raw.map((m) => m.id ?? Number.POSITIVE_INFINITY));
      if (!Number.isFinite(oldest) || oldest === before) break; // no progress: stop instead of looping
      before = oldest;
    }

    const messages = [...byId.values()].sort(
      (a, b) =>
        a.timestamp - b.timestamp ||
        a.fingerprint.localeCompare(b.fingerprint, "en", { numeric: true }),
    );
    const sender = conv.meta?.sender;
    return {
      sourceId: conversationId,
      inboxId: conv.inbox_id ?? null,
      state: conv.status === "resolved" ? "resolved" : "open",
      updatedAt: (conv.last_activity_at ?? 0) * 1000,
      customer: { nickname: sender?.name || undefined, email: sender?.email || undefined },
      messages,
      url: chatwootConversationUrl(this.opts.baseUrl, this.opts.accountId, conversationId),
      fileHosts: [new URL(this.opts.baseUrl).hostname],
    };
  }
}
