import "server-only";
import { createHmac } from "node:crypto";
import { env } from "./env";

/**
 * The person's support-chat token (Crisp CRISP_TOKEN_ID): stable for a user, so their chat follows them across
 * browsers, and unguessable (anyone holding it could read the conversation), so it is derived from a server secret.
 */
export function crispTokenId(userId: string): string {
  return createHmac("sha256", env().BETTER_AUTH_SECRET)
    .update(`crisp-token-id|${userId}`)
    .digest("hex");
}
