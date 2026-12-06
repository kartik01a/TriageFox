import { ChatwootClient } from "@triagefox/connectors";
import type { schema } from "@triagefox/db";
import { type Ctx, openCredentials } from "./rpc/context";

type Connection = typeof schema.connections.$inferSelect;

export interface ChatwootCredentials {
  accessToken: string;
}

/** Private addresses (and plain http) only for a self-hosted install that opted in (ADR 0018). */
export const chatwootAllowPrivate = (ctx: Pick<Ctx, "config">) =>
  ctx.config.APP_MODE === "selfhost" && ctx.config.CHATWOOT_ALLOW_PRIVATE;

/** A Chatwoot connection's client, with its sealed token opened here in the worker. */
export async function chatwootClient(ctx: Ctx, connection: Connection): Promise<ChatwootClient> {
  const { accessToken } = await openCredentials<ChatwootCredentials>(ctx, connection);
  return new ChatwootClient({
    baseUrl: String(connection.metadata.baseUrl),
    accountId: Number(connection.metadata.accountId),
    accessToken,
    allowPrivate: chatwootAllowPrivate(ctx),
    fetch: ctx.fetch,
  });
}
