import { parseChatwootHook, verifyChatwootSignature } from "@triagefox/connectors";
import { decryptHookSecret } from "@triagefox/crypto";
import { findChatwootHookRoutes, handleChatwootHook } from "@triagefox/pipeline";
import { db } from "@/lib/db";
import { env } from "@/lib/env";
import { json } from "@/lib/guards";
import { ipFromHeaders } from "@/lib/ip";
import { allowRequest, tooMany } from "@/lib/limits";
import { logger } from "@/lib/logger";
import { pipelineQueue } from "@/lib/pipeline-queue";

const MAX_BODY_BYTES = 256 * 1024;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Chatwoot webhook receiver (ADR 0018). The URL names the connection; the hook must carry that webhook's
 * signature (Chatwoot 4.11+). Like Crisp hooks, it is only a signal: we record identifiers, schedule work
 * and answer quickly. The worker re-reads the conversation with the sealed token.
 */
export async function POST(
  req: Request,
  { params }: { params: Promise<{ connectionId: string }> },
) {
  const key = env().HOOK_SECRETS_KEY;
  if (!key) return json({ ok: false, error: "Chatwoot hooks are not configured." }, 503);
  const { connectionId } = await params;
  if (!UUID.test(connectionId)) return json({ ok: false }, 404);

  if (!(await allowRequest(`chatwoot-hook:${ipFromHeaders(req.headers)}`, 6000, 60)))
    return tooMany();
  const declared = Number(req.headers.get("content-length") ?? 0);
  if (declared > MAX_BODY_BYTES) return json({ ok: false }, 413);
  const raw = await req.text();
  if (raw.length > MAX_BODY_BYTES) return json({ ok: false }, 413);

  try {
    const target = await findChatwootHookRoutes(db(), connectionId);
    // Unknown, disconnected or without an enabled automation: nothing to do, and nothing to retry.
    if (!target?.hookSecret) return json({ ok: true });

    let secret: string;
    try {
      secret = decryptHookSecret(
        target.hookSecret,
        { orgId: target.orgId, recordId: connectionId, purpose: "connection.hookSecret" },
        key,
      );
    } catch {
      logger.error({ connectionId }, "chatwoot hook secret could not be opened");
      return json({ ok: false }, 401);
    }

    // Signature and freshness first, before anything else touches the payload.
    const verdict = verifyChatwootSignature({
      secret,
      timestamp: req.headers.get("x-chatwoot-timestamp"),
      signature: req.headers.get("x-chatwoot-signature"),
      rawBody: raw,
    });
    if (verdict !== "ok") {
      logger.warn({ verdict }, "chatwoot hook rejected");
      return json({ ok: false }, 401); // the same answer for every reason
    }

    const event = parseChatwootHook(raw, {
      connectionId,
      deliveryId: req.headers.get("x-chatwoot-delivery"),
    });
    if (!event) return json({ ok: true });

    const result = await handleChatwootHook(
      { db: db(), queue: pipelineQueue().queue },
      target,
      event,
    );
    logger.info(
      { outcome: result.outcome, threads: result.threads, kind: event.kind },
      "chatwoot hook handled",
    );
    return json({ ok: true });
  } catch (err) {
    logger.error({ err: (err as Error).message }, "chatwoot hook failed");
    return json({ ok: false }, 500); // a real fault (database, Redis)
  }
}
