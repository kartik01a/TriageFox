import { parseDiscordWebhookUrl } from "@triagefox/connectors";
import { RpcError } from "@triagefox/rpc";
import { z } from "zod";
import { audit, createPendingConnection, deletePendingConnection } from "@/lib/connections";
import { json, managerGuard, rpcErrorResponse } from "@/lib/guards";
import { rpc } from "@/lib/rpc";

const body = z.object({
  webhookUrl: z.string().trim().min(20).max(300),
  channelType: z.enum(["forum", "text"]),
});

/**
 * Connects a Discord channel through its webhook (ADR 0020). The address is the secret: it is sealed
 * here with the worker's public key, and the worker checks it by sending a test message.
 */
export async function POST(req: Request) {
  const guard = await managerGuard(req);
  if (!guard.ok) return guard.response;
  const parsed = body.safeParse(await req.json().catch(() => null));
  const url = parsed.success ? parseDiscordWebhookUrl(parsed.data.webhookUrl) : null;
  if (!parsed.success || !url)
    return json(
      {
        ok: false,
        error:
          "That is not a Discord webhook address. It starts with https://discord.com/api/webhooks/",
      },
      400,
    );
  const orgId = guard.ctx.workspace.id;
  const userId = guard.ctx.session.user.id;
  const connectionId = await createPendingConnection({
    orgId,
    userId,
    provider: "discord",
    authType: "webhook",
    credentials: { url, channelType: parsed.data.channelType },
  });
  try {
    const out = await rpc().call("discord.connect", { orgId, connectionId });
    await audit({
      orgId,
      actorUserId: userId,
      action: "connection.created",
      target: connectionId,
      metadata: { provider: "discord" },
    });
    return json({ ok: true, connectionId, name: out.name });
  } catch (err) {
    // The worker removes the connection itself when it refuses; this covers it not answering at all.
    if (!(err instanceof RpcError) || err.code === "unavailable")
      await deletePendingConnection(orgId, connectionId);
    return rpcErrorResponse(err);
  }
}
