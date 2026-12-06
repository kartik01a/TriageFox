import type { ChatConversation } from "@triagefox/connectors";
import type { schema } from "@triagefox/db";
import type { CrispSource } from "./deps";

type Connection = typeof schema.connections.$inferSelect;

/** One connected chat tool, as the pipeline uses it: read a conversation, and how to word its failures. */
export interface ChatSource {
  provider: string;
  fetchConversation(sourceId: string): Promise<ChatConversation>;
  /** Shown on the connection when the tool refuses our access. */
  revokedDetail: string;
  /** Recorded on the thread when the conversation was deleted at the tool. */
  goneDetail: string;
}

export interface SourceDeps {
  /** The platform's Crisp client; throws when Crisp is not configured. */
  crisp: () => CrispSource;
}

/** The source behind a connection, or null when the connection is not a usable chat source. */
export function chatSource(deps: SourceDeps, connection: Connection): ChatSource | null {
  if (connection.provider === "crisp") {
    const websiteId = String(connection.metadata.websiteId ?? "");
    if (!websiteId) return null;
    return {
      provider: "crisp",
      fetchConversation: (sessionId) => deps.crisp().fetchConversation(websiteId, sessionId),
      revokedDetail: "Crisp no longer allows access. Reinstall the TriageFox plugin to reconnect.",
      goneDetail: "The conversation no longer exists in Crisp.",
    };
  }
  return null;
}
