import { createHash, createHmac, timingSafeEqual } from "node:crypto";
import { z } from "zod";
import type { SignatureResult } from "./crisp-events";

/** How far a hook's timestamp may differ from our clock (replay protection). Chatwoot sends seconds. */
export const CHATWOOT_HOOK_TOLERANCE_SEC = 5 * 60;

/**
 * Chatwoot webhooks (v4.11+) are signed per webhook: `X-Chatwoot-Signature: sha256=<hex>` where the hex is
 * HMAC-SHA256 over `<X-Chatwoot-Timestamp>.<raw body>` with the webhook's secret (docs/integrations/chatwoot.md).
 */
export function verifyChatwootSignature(opts: {
  secret: string;
  timestamp: string | null | undefined;
  signature: string | null | undefined;
  rawBody: string;
  nowMs?: number;
  toleranceSec?: number;
}): SignatureResult {
  const { timestamp, signature } = opts;
  if (!timestamp || !signature) return "missing";
  const expected = `sha256=${createHmac("sha256", opts.secret).update(`${timestamp}.${opts.rawBody}`).digest("hex")}`;
  const a = Buffer.from(expected);
  const b = Buffer.from(signature);
  if (a.length !== b.length || !timingSafeEqual(a, b)) return "bad_signature";
  const ts = Number(timestamp);
  if (!Number.isInteger(ts)) return "bad_signature";
  const nowSec = (opts.nowMs ?? Date.now()) / 1000;
  return Math.abs(nowSec - ts) <= (opts.toleranceSec ?? CHATWOOT_HOOK_TOLERANCE_SEC)
    ? "ok"
    : "stale";
}

export type ChatwootHookKind =
  | "customer_message" // re-evaluate after the quiet window
  | "operator_message" // context for the next evaluation, no work of its own
  | "resolved" // evaluate immediately
  | "reopened" // back to open/pending: normal quiet window
  | "ignored"; // notes, activity, other events

export interface ChatwootHookEvent {
  kind: ChatwootHookKind;
  accountId: number | null;
  /** The per-account conversation number, as used in API paths. */
  conversationId: string | null;
  inboxId: number | null;
  event: string;
  /** Stable across redeliveries of the same hook, and unique per connection. */
  dedupeKey: string;
  /** IDs and flags only: this is what gets stored. Never message content. */
  meta: Record<string, unknown>;
}

const hookSchema = z.object({ event: z.string().min(1) }).passthrough();
const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : null);

export function parseChatwootHook(
  rawBody: string,
  opts: { connectionId: string; deliveryId?: string | null },
): ChatwootHookEvent | null {
  let json: unknown;
  try {
    json = JSON.parse(rawBody);
  } catch {
    return null;
  }
  const parsed = hookSchema.safeParse(json);
  if (!parsed.success) return null;
  const b = parsed.data as Record<string, unknown>;
  const event = parsed.data.event;
  const account = (b.account ?? {}) as Record<string, unknown>;
  const accountId = num(account.id);

  let kind: ChatwootHookKind = "ignored";
  let conversationId: number | null = null;
  let inboxId: number | null = null;
  let messageId: number | null = null;
  let status: string | null = null;
  let messageType: string | null = null;
  let isPrivate = false;

  if (event === "message_created") {
    const conv = (b.conversation ?? {}) as Record<string, unknown>;
    const inbox = (b.inbox ?? {}) as Record<string, unknown>;
    conversationId = num(conv.id);
    inboxId = num(inbox.id) ?? num(conv.inbox_id);
    messageId = num(b.id);
    messageType = typeof b.message_type === "string" ? b.message_type : null;
    isPrivate = b.private === true;
    if (!isPrivate && messageType === "incoming") kind = "customer_message";
    else if (!isPrivate && messageType === "outgoing") kind = "operator_message";
  } else if (event === "conversation_status_changed") {
    conversationId = num(b.id);
    inboxId = num(b.inbox_id);
    status = typeof b.status === "string" ? b.status : null;
    if (status === "resolved") kind = "resolved";
    else if (status === "open" || status === "pending") kind = "reopened";
  }
  if (conversationId === null) kind = "ignored";

  const identity =
    opts.deliveryId ||
    [event, messageId ?? "", conversationId ?? "", status ?? "", b.timestamp ?? ""].join("|");
  const dedupeKey = createHash("sha256")
    .update(["chatwoot", opts.connectionId, identity].join("|"))
    .digest("hex");

  return {
    kind,
    accountId,
    conversationId: conversationId === null ? null : String(conversationId),
    inboxId,
    event,
    dedupeKey,
    meta: {
      accountId,
      conversationId,
      inboxId,
      messageId,
      messageType,
      private: isPrivate,
      status,
    },
  };
}
