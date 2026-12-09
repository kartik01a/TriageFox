/** The Crisp chat as the browser sees it: a queue (an array) until Crisp loads, then Crisp's own object. */
type CrispCommand = unknown[];
type CrispQueue = { push: (command: CrispCommand) => void };

declare global {
  interface Window {
    $crisp?: CrispQueue;
    CRISP_TOKEN_ID?: string | null;
  }
}

export function crispPush(command: CrispCommand) {
  const queue: CrispQueue = window.$crisp ?? ([] as CrispCommand[]);
  window.$crisp = queue;
  queue.push(command);
}

/**
 * Points the chat at a person's own conversation history (Crisp "session continuity"), or at a fresh anonymous
 * one with null. Without this, the chat follows the browser, so the next person to sign in on it would see the
 * previous person's conversation. Before Crisp loads it reads the token at start; after, it needs a reset.
 */
export function setCrispUser(tokenId: string | null) {
  if ((window.CRISP_TOKEN_ID ?? null) === tokenId) return;
  window.CRISP_TOKEN_ID = tokenId;
  const loaded = window.$crisp !== undefined && !Array.isArray(window.$crisp);
  if (loaded) crispPush(["do", "session:reset"]);
}
