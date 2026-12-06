// ---- Chat sources (Crisp, Chatwoot, …) ------------------------------------------------------------
// The pipeline sees every chat tool through these shapes. Conversations are fetched on demand and held in
// memory only: transcripts are never stored (docs/security.md §4).

export interface ChatMessage {
  /** The message's id, unique within the conversation; our cursor for "what have we processed". */
  fingerprint: string;
  /** Milliseconds. */
  timestamp: number;
  role: "customer" | "operator" | "note";
  kind: "text" | "file";
  text?: string;
  /** `durationSec`: length of a voice or video message, when the source says. */
  file?: { name: string; url: string; mime: string; durationSec?: number };
}

export interface ChatConversation {
  /** The conversation's id at the source (Crisp session id, Chatwoot conversation number). */
  sourceId: string;
  state: "open" | "resolved";
  /** Milliseconds. */
  updatedAt: number;
  customer: { nickname?: string; email?: string; verified?: boolean };
  /** Oldest first. System events are dropped. */
  messages: ChatMessage[];
  /** The conversation in the source's own inbox, for the ticket's "Source:" line. */
  url: string;
  /** The only hosts customer files may be downloaded from (with `safeDownload`). */
  fileHosts: string[];
  /** File links on `fileHosts` may redirect to any public https host (a Chatwoot install's storage bucket). */
  followFileRedirects?: boolean;
}

/** A recently active conversation, for reconcile. */
export interface ChatConversationRef {
  sourceId: string;
  /** Milliseconds. */
  updatedAt: number;
  state: "open" | "resolved";
}
