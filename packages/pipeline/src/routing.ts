import { type Db, sql } from "@triagefox/db";

export interface CrispRoute {
  orgId: string;
  connectionId: string;
  automationId: string;
  quietWindowSec: number;
}

export interface ReconcileTarget extends CrispRoute {
  websiteId: string;
}

/**
 * Which workspace and automations does a Crisp website belong to? A hook only knows the website id and
 * the runtime role cannot read across workspaces, so this goes through narrow database functions that
 * return identifiers only (migration 0005).
 */
/** Whether a Crisp website is linked to any workspace (yes/no only; for the in-Crisp widget). */
export async function isCrispWebsiteLinked(db: Db, websiteId: string): Promise<boolean> {
  const rows = await db.execute<{ linked: boolean }>(
    sql`select crisp_website_linked(${websiteId}) as linked`,
  );
  return rows[0]?.linked === true;
}

export async function findCrispRoutes(db: Db, websiteId: string): Promise<CrispRoute[]> {
  const rows = await db.execute<{
    org_id: string;
    connection_id: string;
    automation_id: string;
    quiet_window_sec: number;
  }>(
    sql`select org_id, connection_id, automation_id, quiet_window_sec from crisp_routes(${websiteId})`,
  );
  return rows.map((r) => ({
    orgId: r.org_id,
    connectionId: r.connection_id,
    automationId: r.automation_id,
    quietWindowSec: Number(r.quiet_window_sec),
  }));
}

export interface ChatwootHookRoutes {
  orgId: string;
  /** Encrypted with HOOK_SECRETS_KEY; open with `decryptHookSecret`. */
  hookSecret: string | null;
  /** Watched Chatwoot inboxes; null = all. */
  inboxIds: number[] | null;
  routes: CrispRoute[];
}

/** Everything the Chatwoot webhook route needs about one connection (migration 0015), or null. */
export async function findChatwootHookRoutes(
  db: Db,
  connectionId: string,
): Promise<ChatwootHookRoutes | null> {
  const rows = await db.execute<{
    org_id: string;
    hook_secret: string | null;
    inbox_ids: unknown;
    automation_id: string;
    quiet_window_sec: number;
  }>(
    sql`select org_id, hook_secret, inbox_ids, automation_id, quiet_window_sec from chatwoot_hook_routes(${connectionId}::uuid)`,
  );
  const first = rows[0];
  if (!first) return null;
  const ids = Array.isArray(first.inbox_ids)
    ? first.inbox_ids.filter((n): n is number => typeof n === "number")
    : null;
  return {
    orgId: first.org_id,
    hookSecret: first.hook_secret,
    inboxIds: ids && ids.length > 0 ? ids : null,
    routes: rows.map((r) => ({
      orgId: r.org_id,
      connectionId,
      automationId: r.automation_id,
      quietWindowSec: Number(r.quiet_window_sec),
    })),
  };
}

export async function listChatwootReconcileTargets(db: Db): Promise<CrispRoute[]> {
  const rows = await db.execute<{
    org_id: string;
    connection_id: string;
    automation_id: string;
    quiet_window_sec: number;
  }>(
    sql`select org_id, connection_id, automation_id, quiet_window_sec from chatwoot_reconcile_targets()`,
  );
  return rows.map((r) => ({
    orgId: r.org_id,
    connectionId: r.connection_id,
    automationId: r.automation_id,
    quietWindowSec: Number(r.quiet_window_sec),
  }));
}

export async function listReconcileTargets(db: Db): Promise<ReconcileTarget[]> {
  const rows = await db.execute<{
    org_id: string;
    connection_id: string;
    website_id: string;
    automation_id: string;
    quiet_window_sec: number;
  }>(
    sql`select org_id, connection_id, website_id, automation_id, quiet_window_sec from crisp_reconcile_targets()`,
  );
  return rows.map((r) => ({
    orgId: r.org_id,
    connectionId: r.connection_id,
    websiteId: r.website_id,
    automationId: r.automation_id,
    quietWindowSec: Number(r.quiet_window_sec),
  }));
}

export async function purgeOldSourceEvents(db: Db, days: number): Promise<number> {
  const rows = await db.execute<{ count: string }>(
    sql`select purge_old_source_events(${days}) as count`,
  );
  return Number(rows[0]?.count ?? 0);
}

/** Clears sealed model outputs older than `days` (counts, cost and decisions stay). */
export async function clearOldAiOutputs(db: Db, days: number): Promise<number> {
  const rows = await db.execute<{ count: string }>(
    sql`select clear_old_ai_outputs(${days}) as count`,
  );
  return Number(rows[0]?.count ?? 0);
}
