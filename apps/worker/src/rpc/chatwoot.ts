import { ProviderError } from "@triagefox/connectors";
import { encryptHookSecret } from "@triagefox/crypto";
import type { schema } from "@triagefox/db";
import { RpcError } from "@triagefox/rpc";
import { chatwootClient } from "../chatwoot";
import { type Ctx, failWith, updateConnection } from "./context";

type Connection = typeof schema.connections.$inferSelect;

/**
 * Checks a Chatwoot token, adds our signed webhook and activates the connection (ADR 0018). Used for a new
 * connection and for a reconnect with a new token. `credentialsSealed` is the token sealed for this
 * connection; `cleanup` runs when it fails (a new connection is deleted, a reconnect keeps the old one).
 */
export async function linkChatwoot(
  ctx: Ctx,
  c: Connection,
  credentialsSealed: string,
  cleanup: () => Promise<void>,
) {
  const refuse = async (message: string, code: "invalid" | "not_configured" = "invalid") => {
    await cleanup();
    throw new RpcError(code, message);
  };
  const fail = async (err: unknown): Promise<never> => {
    await cleanup();
    return failWith(ctx, null, "Chatwoot", err);
  };
  const key = ctx.config.HOOK_SECRETS_KEY;
  if (!key) return refuse("Chatwoot is not set up on this server.", "not_configured");

  const candidate = { ...c, credentialsSealed };
  let client: Awaited<ReturnType<typeof chatwootClient>>;
  let profile: Awaited<ReturnType<typeof client.profile>>;
  try {
    client = await chatwootClient(ctx, candidate);
    profile = await client.profile();
  } catch (err) {
    if (err instanceof ProviderError && err.kind === "auth")
      return refuse(
        "Chatwoot did not accept this access token. Copy it again from the user's Profile settings.",
      );
    if (err instanceof ProviderError && (err.kind === "invalid" || err.kind === "not_found"))
      return refuse(
        "TriageFox could not reach the Chatwoot API at that address. Check the address (for example https://app.chatwoot.com).",
      );
    return fail(err);
  }
  if (profile.role === null)
    return refuse(
      `This user is not a member of Chatwoot account ${String(c.metadata.accountId)}. Check the account id in the Chatwoot address bar.`,
    );
  if (profile.role !== "administrator")
    return refuse(
      "This Chatwoot user needs the Administrator role, so TriageFox can add its webhook. Change the role under Settings → Agents.",
    );

  let webhook: { id: number; secret: string };
  try {
    webhook = await client.createWebhook(`${ctx.config.APP_URL}/api/webhooks/chatwoot/${c.id}`);
  } catch (err) {
    if (err instanceof ProviderError && err.kind === "invalid")
      return refuse(
        "Chatwoot did not return a webhook signing secret. TriageFox needs Chatwoot 4.11 or newer.",
      );
    return fail(err);
  }
  try {
    const inboxes = await client.inboxes();
    const oldWebhook = c.metadata.webhookId ? Number(c.metadata.webhookId) : null;
    await updateConnection(ctx, c, {
      credentialsSealed,
      status: "active",
      statusDetail: null,
      lastVerifiedAt: new Date(),
      metadata: {
        ...c.metadata,
        accountName: profile.accountName ?? `Account ${String(c.metadata.accountId)}`,
        webhookId: webhook.id,
        hookSecret: encryptHookSecret(
          webhook.secret,
          { orgId: c.orgId, recordId: c.id, purpose: "connection.hookSecret" },
          key,
        ),
        inboxIds: Array.isArray(c.metadata.inboxIds) ? c.metadata.inboxIds : null,
      },
    });
    // A reconnect leaves the old webhook behind; remove it so Chatwoot stops sending twice.
    if (oldWebhook && oldWebhook !== webhook.id)
      await client.deleteWebhook(oldWebhook).catch(() => undefined);
    return { accountName: profile.accountName ?? "Chatwoot", inboxes };
  } catch (err) {
    await client.deleteWebhook(webhook.id).catch(() => undefined);
    return fail(err);
  }
}
