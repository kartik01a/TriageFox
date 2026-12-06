import { ProviderError } from "@triagefox/connectors";
import { and, eq, schema, withOrg } from "@triagefox/db";
import {
  listChatwootReconcileTargets,
  listReconcileTargets,
  scheduleEvaluation,
} from "@triagefox/pipeline";
import type { PipelineDeps } from "./deps";
import { chatSource } from "./sources";

export interface ReconcileOptions {
  /** How far back to look for recently active conversations. */
  lookbackMs: number;
  /** Safety cap on conversation pages per website per run (20 conversations each). */
  maxPages?: number;
}

export interface ReconcileSummary {
  websites: number;
  scheduled: number;
  failedWebsites: number;
}

type Target = { orgId: string; connectionId: string; automationId: string; quietWindowSec: number };

/**
 * Chat tools can drop hooks (Crisp after repeated failures, Chatwoot on a timeout). Every few minutes, look
 * at recently active conversations and schedule an evaluation for any whose latest activity we have not
 * processed. Idempotent: a conversation we already evaluated (same `updated_at`) is left alone, and one
 * that is already waiting for its quiet window is not postponed.
 */
export async function reconcileSources(
  deps: PipelineDeps,
  opts: ReconcileOptions,
): Promise<ReconcileSummary> {
  const crisp = await reconcileTargets(deps, opts, await listReconcileTargets(deps.db));
  const chatwoot = deps.chatwoot
    ? await reconcileTargets(deps, opts, await listChatwootReconcileTargets(deps.db))
    : { websites: 0, scheduled: 0, failedWebsites: 0 };
  return {
    websites: crisp.websites + chatwoot.websites,
    scheduled: crisp.scheduled + chatwoot.scheduled,
    failedWebsites: crisp.failedWebsites + chatwoot.failedWebsites,
  };
}

/** Kept for callers and tests that only reconcile Crisp. */
export async function reconcileCrisp(deps: PipelineDeps, opts: ReconcileOptions) {
  return reconcileTargets(deps, opts, await listReconcileTargets(deps.db));
}

async function reconcileTargets(
  deps: PipelineDeps,
  opts: ReconcileOptions,
  targets: Target[],
): Promise<ReconcileSummary> {
  const now = (deps.now ?? (() => new Date()))();
  const since = now.getTime() - opts.lookbackMs;
  const maxPages = opts.maxPages ?? 10;
  const byConnection = new Map<string, Target[]>();
  for (const t of targets)
    byConnection.set(t.connectionId, [...(byConnection.get(t.connectionId) ?? []), t]);

  const summary: ReconcileSummary = {
    websites: byConnection.size,
    scheduled: 0,
    failedWebsites: 0,
  };
  for (const [connectionId, automations] of byConnection) {
    const first = automations[0];
    if (!first) continue;
    const [connection] = await withOrg(deps.db, first.orgId, (tx) =>
      tx.select().from(schema.connections).where(eq(schema.connections.id, connectionId)),
    );
    const source = connection ? chatSource(deps, connection) : null;
    if (!source) continue;
    try {
      for (let page = 1; page <= maxPages; page++) {
        const refs = await source.listConversations(page);
        if (refs.length === 0) break;
        for (const ref of refs.filter((r) => r.updatedAt >= since)) {
          for (const a of automations) {
            const wanted = await withOrg(deps.db, a.orgId, async (tx) => {
              const [thread] = await tx
                .select()
                .from(schema.threads)
                .where(
                  and(
                    eq(schema.threads.automationId, a.automationId),
                    eq(schema.threads.sourceType, "conversation"),
                    eq(schema.threads.sourceId, ref.sourceId),
                  ),
                );
              if (thread?.sourceUpdatedAt && ref.updatedAt <= thread.sourceUpdatedAt.getTime())
                return null; // already processed
              if (thread) return thread.id;
              const [created] = await tx
                .insert(schema.threads)
                .values({
                  orgId: a.orgId,
                  automationId: a.automationId,
                  sourceId: ref.sourceId,
                  lastEventAt: now,
                  state: ref.state,
                })
                .onConflictDoNothing()
                .returning({ id: schema.threads.id });
              return created?.id ?? null;
            });
            if (!wanted) continue;
            const r = await scheduleEvaluation(
              deps.queue,
              { orgId: a.orgId, threadId: wanted },
              a.quietWindowSec * 1000,
              { restart: false },
            );
            if (r === "created") summary.scheduled++;
          }
        }
        // Conversations come newest first: once a whole page is older than the window, stop paging.
        if (refs.every((r) => r.updatedAt < since)) break;
      }
    } catch (err) {
      summary.failedWebsites++;
      if (err instanceof ProviderError && err.kind === "auth") {
        await withOrg(deps.db, first.orgId, (tx) =>
          tx
            .update(schema.connections)
            .set({ status: "revoked", statusDetail: source.revokedDetail })
            .where(eq(schema.connections.id, connectionId)),
        );
        // Tell the owner once (the connection was active, or it would not be a target).
        await deps
          .onRevoked?.({
            orgId: first.orgId,
            id: connectionId,
            provider: source.provider,
            detail: source.revokedDetail,
          })
          .catch(() => undefined);
      }
      deps.log.warn(
        { connectionId, provider: source.provider, err: (err as Error).message },
        "reconcile failed for a connection",
      );
    }
  }
  return summary;
}
