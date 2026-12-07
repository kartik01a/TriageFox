import { and, desc, eq, schema, sql, withOrg } from "@triagefox/db";
import { db } from "@/lib/db";
import { json, managerGuard } from "@/lib/guards";

/** Polled while a link code is shown: has it been entered on our settings page inside Crisp yet? */
export async function POST(req: Request) {
  const guard = await managerGuard(req);
  if (!guard.ok) return guard.response;
  const orgId = guard.ctx.workspace.id;
  const result = await withOrg(db(), orgId, async (tx) => {
    const [code] = await tx
      .select()
      .from(schema.crispLinkCodes)
      .where(eq(schema.crispLinkCodes.orgId, orgId))
      .orderBy(desc(schema.crispLinkCodes.createdAt))
      .limit(1);
    if (!code) return { status: "none" as const };
    if (!code.usedAt)
      return { status: code.expiresAt < new Date() ? ("expired" as const) : ("waiting" as const) };
    const [conn] = await tx
      .select({ id: schema.connections.id })
      .from(schema.connections)
      .where(
        and(
          eq(schema.connections.provider, "crisp"),
          sql`${schema.connections.metadata}->>'websiteId' = ${code.websiteId}`,
        ),
      );
    return conn
      ? { status: "linked" as const, connectionId: conn.id }
      : { status: "none" as const };
  });
  if (result.status === "linked")
    return json({ ok: true, status: "linked", connectionId: result.connectionId });
  return json({ ok: true, status: result.status });
}
