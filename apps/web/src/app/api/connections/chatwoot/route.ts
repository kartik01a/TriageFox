import { checkInboxLimit } from "@triagefox/billing";
import { normalizeChatwootUrl } from "@triagefox/connectors";
import { sealSecret } from "@triagefox/crypto";
import { and, eq, schema, sql, withOrg } from "@triagefox/db";
import { RpcError } from "@triagefox/rpc";
import { z } from "zod";
import { billingEnabled } from "@/lib/billing";
import { audit, createPendingConnection, deletePendingConnection } from "@/lib/connections";
import { db } from "@/lib/db";
import { env } from "@/lib/env";
import { json, managerGuard, rpcErrorResponse } from "@/lib/guards";
import { publicKeyring } from "@/lib/keyring";
import { rpc } from "@/lib/rpc";

const body = z.object({
  baseUrl: z.string().trim().min(4).max(300),
  accountId: z.coerce.number().int().min(1).max(2_147_483_647),
  accessToken: z
    .string()
    .trim()
    .regex(/^[A-Za-z0-9_-]{10,200}$/),
  /** Set when replacing the token of an existing connection (keeps its automation and history). */
  reconnectId: z.uuid().optional(),
});

const isUniqueViolation = (err: unknown) =>
  (err as { code?: string }).code === "23505" ||
  (err as { cause?: { code?: string } }).cause?.code === "23505";

/**
 * Connects a Chatwoot account (ADR 0018). The token is sealed here with the worker's public key; the
 * worker checks it, adds our signed webhook and activates the connection.
 */
export async function POST(req: Request) {
  const guard = await managerGuard(req);
  if (!guard.ok) return guard.response;
  if (!env().HOOK_SECRETS_KEY)
    return json({ ok: false, error: "Chatwoot isn't set up on this server yet." }, 501);
  const parsed = body.safeParse(await req.json().catch(() => null));
  const baseUrl = parsed.success ? normalizeChatwootUrl(parsed.data.baseUrl) : null;
  if (!parsed.success || !baseUrl)
    return json(
      {
        ok: false,
        error:
          "Check the Chatwoot address, the account number and the access token, then try again.",
      },
      400,
    );
  const { accountId, accessToken, reconnectId } = parsed.data;
  const orgId = guard.ctx.workspace.id;
  const userId = guard.ctx.session.user.id;

  // The same Chatwoot account already in this workspace?
  const [existing] = await withOrg(db(), orgId, (tx) =>
    tx
      .select()
      .from(schema.connections)
      .where(
        and(
          eq(schema.connections.provider, "chatwoot"),
          sql`${schema.connections.metadata}->>'baseUrl' = ${baseUrl}`,
          sql`${schema.connections.metadata}->>'accountId' = ${String(accountId)}`,
        ),
      ),
  );

  if (reconnectId) {
    if (!existing || existing.id !== reconnectId || existing.status === "pending")
      return json(
        { ok: false, error: "Reconnect with the same Chatwoot address and account number." },
        400,
      );
    try {
      const credentialsSealed = await sealSecret(
        JSON.stringify({ accessToken }),
        { orgId, recordId: existing.id, purpose: "connection.credentials" },
        publicKeyring(),
      );
      const out = await rpc().call("chatwoot.reconnect", {
        orgId,
        connectionId: existing.id,
        credentialsSealed,
      });
      await audit({
        orgId,
        actorUserId: userId,
        action: "connection.reconnected",
        target: existing.id,
        metadata: { provider: "chatwoot" },
      });
      return json({ ok: true, connectionId: existing.id, accountName: out.accountName });
    } catch (err) {
      return rpcErrorResponse(err);
    }
  }

  if (existing) {
    // A half-finished attempt from earlier is cleared; a working connection is not replaced.
    if (existing.status !== "pending")
      return json(
        {
          ok: false,
          error:
            "This Chatwoot account is already connected here. Use Reconnect on the Connections page to change its token.",
        },
        400,
      );
    await deletePendingConnection(orgId, existing.id);
  }
  if (billingEnabled() && !(await checkInboxLimit(db(), orgId)).ok)
    return json(
      {
        ok: false,
        error: "Your plan's connected inboxes are all in use. Upgrade on the Billing page.",
      },
      402,
    );

  let connectionId: string;
  try {
    connectionId = await createPendingConnection({
      orgId,
      userId,
      provider: "chatwoot",
      authType: "token",
      credentials: { accessToken },
      metadata: { baseUrl, accountId },
    });
  } catch (err) {
    if (isUniqueViolation(err))
      return json(
        {
          ok: false,
          error: "This Chatwoot account is already connected to another TriageFox workspace.",
        },
        409,
      );
    throw err;
  }
  try {
    const out = await rpc().call("chatwoot.connect", { orgId, connectionId });
    await audit({
      orgId,
      actorUserId: userId,
      action: "connection.created",
      target: connectionId,
      metadata: { provider: "chatwoot" },
    });
    return json({ ok: true, connectionId, accountName: out.accountName });
  } catch (err) {
    // The worker removes the connection itself when it refuses; this covers it not answering at all.
    if (!(err instanceof RpcError) || err.code === "unavailable")
      await deletePendingConnection(orgId, connectionId);
    return rpcErrorResponse(err);
  }
}
