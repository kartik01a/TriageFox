import type { ChatConversation, ChatConversationRef } from "@triagefox/connectors";
import type { schema } from "@triagefox/db";
import type { CrispSource } from "./deps";

type Connection = typeof schema.connections.$inferSelect;

/** One connected chat tool, as the pipeline uses it: read conversations, and how to word its failures. */
export interface ChatSource {
  provider: string;
  fetchConversation(sourceId: string): Promise<ChatConversation>;
  /** One page (newest activity first) of recently active conversations in watched inboxes. */
  listConversations(page: number): Promise<ChatConversationRef[]>;
  /** Shown on the connection when the tool refuses our access. */
  revokedDetail: string;
  /** Recorded on the thread when the conversation was deleted at the tool. */
  goneDetail: string;
}

/** What a Chatwoot connection's client offers (opened in the worker with the sealed token). */
export interface ChatwootSource {
  fetchConversation(id: string): Promise<ChatConversation>;
  listConversations(page: number): Promise<(ChatConversationRef & { inboxId: number | null })[]>;
}

export interface SourceDeps {
  /** The platform's Crisp client; throws when Crisp is not configured. */
  crisp: () => CrispSource;
  /** A Chatwoot connection's client (opens its sealed token). Absent where Chatwoot is not wired in. */
  chatwoot?: (connection: Connection) => Promise<ChatwootSource>;
}

/** The source behind a connection, or null when the connection is not a usable chat source. */
export function chatSource(deps: SourceDeps, connection: Connection): ChatSource | null {
  if (connection.provider === "crisp") {
    const websiteId = String(connection.metadata.websiteId ?? "");
    if (!websiteId) return null;
    return {
      provider: "crisp",
      fetchConversation: (sessionId) => deps.crisp().fetchConversation(websiteId, sessionId),
      listConversations: async (page) =>
        (await deps.crisp().listConversations(websiteId, page)).map((r) => ({
          sourceId: r.sessionId,
          updatedAt: r.updatedAt,
          state: r.state,
        })),
      revokedDetail: "Crisp no longer allows access. Reinstall the TriageFox plugin to reconnect.",
      goneDetail: "The conversation no longer exists in Crisp.",
    };
  }
  if (connection.provider === "chatwoot") {
    const open = deps.chatwoot;
    if (!open || !connection.metadata.baseUrl || !connection.metadata.accountId) return null;
    const watched = Array.isArray(connection.metadata.inboxIds)
      ? (connection.metadata.inboxIds as number[])
      : null;
    return {
      provider: "chatwoot",
      fetchConversation: async (id) => (await open(connection)).fetchConversation(id),
      listConversations: async (page) =>
        (await (await open(connection)).listConversations(page)).filter(
          (r) => !watched?.length || (r.inboxId !== null && watched.includes(r.inboxId)),
        ),
      revokedDetail:
        "Chatwoot no longer accepts TriageFox's access token. Reconnect Chatwoot on the Connections page.",
      goneDetail: "The conversation no longer exists in Chatwoot.",
    };
  }
  return null;
}
