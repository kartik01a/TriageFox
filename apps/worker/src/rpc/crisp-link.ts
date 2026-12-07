import {
  type CrispPluginClient,
  hashCrispLinkCode,
  normalizeCrispLinkCode,
} from "@triagefox/connectors";
import { and, eq, schema, sql, withOrg } from "@triagefox/db";
import type { RpcInput, RpcOutput } from "@triagefox/rpc";
import type { Ctx } from "./context";

const isUniqueViolation = (err: unknown) =>
  (err as { code?: string }).code === "23505" ||
  (err as { cause?: { code?: string } }).cause?.code === "23505";

/**
 * Links a Crisp website at plugin install (ADR 0019). Our settings page inside Crisp sends the website
 * id, Crisp's per-website token and the one-time code the owner got in TriageFox. The token proves the
 * request comes from that website's Crisp (only Crisp and its operators have it); the code says which
 * workspace, and only that workspace's owner or admin has seen it.
 */
export async function linkCrispWithCode(
  ctx: Ctx,
  crisp: Pick<CrispPluginClient, "verifyWebsiteToken" | "getWebsiteName">,
  input: RpcInput<"crisp.linkWithCode">,
): Promise<RpcOutput<"crisp.linkWithCode">> {
  if (!(await crisp.verifyWebsiteToken(input.websiteId, input.token))) return { status: "invalid" };
  const normalized = normalizeCrispLinkCode(input.code);
  if (!normalized) return { status: "bad_code" };

  const rows = await ctx.db.execute<{
    code_id: string;
    org_id: string;
    created_by: string | null;
    org_name: string;
  }>(
    sql`select code_id, org_id, created_by, org_name from crisp_link_code_lookup(${hashCrispLinkCode(normalized)})`,
  );
  const code = rows[0];
  if (!code) return { status: "bad_code" };

  const websiteName = await crisp.getWebsiteName(input.websiteId).catch(() => undefined);
  try {
    await withOrg(ctx.db, code.org_id, async (tx) => {
      // Single use, even when two saves race: only one update can claim it.
      const claimed = await tx
        .update(schema.crispLinkCodes)
        .set({ usedAt: new Date(), websiteId: input.websiteId })
        .where(
          and(
            eq(schema.crispLinkCodes.id, code.code_id),
            sql`${schema.crispLinkCodes.usedAt} is null`,
          ),
        )
        .returning({ id: schema.crispLinkCodes.id });
      if (claimed.length === 0) throw new CodeUsed();

      const [own] = await tx
        .select({ id: schema.connections.id, metadata: schema.connections.metadata })
        .from(schema.connections)
        .where(
          and(
            eq(schema.connections.provider, "crisp"),
            sql`${schema.connections.metadata}->>'websiteId' = ${input.websiteId}`,
          ),
        );
      let connectionId: string;
      if (own) {
        // Reinstalled on a website this workspace already had: reactivate it, keeping its automation.
        await tx
          .update(schema.connections)
          .set({
            status: "active",
            statusDetail: null,
            lastVerifiedAt: new Date(),
            metadata: { ...own.metadata, websiteName: websiteName ?? own.metadata.websiteName },
          })
          .where(eq(schema.connections.id, own.id));
        connectionId = own.id;
      } else {
        const [row] = await tx
          .insert(schema.connections)
          .values({
            orgId: code.org_id,
            provider: "crisp",
            authType: "plugin_install",
            status: "active",
            lastVerifiedAt: new Date(),
            createdBy: code.created_by,
            metadata: { websiteId: input.websiteId, websiteName: websiteName ?? null },
          })
          .returning({ id: schema.connections.id });
        if (!row) throw new Error("connection insert returned nothing");
        connectionId = row.id;
      }
      // On behalf of the owner/admin who made the code (ids only).
      await tx.insert(schema.auditLog).values({
        orgId: code.org_id,
        actorUserId: code.created_by,
        action: own ? "connection.reconnected" : "connection.created",
        target: connectionId,
        metadata: { provider: "crisp", via: "link_code" },
      });
    });
  } catch (err) {
    if (err instanceof CodeUsed) return { status: "bad_code" };
    // The website is linked to another workspace (one website, one workspace). The code stays unused.
    if (isUniqueViolation(err)) return { status: "taken", websiteName };
    throw err;
  }
  return { status: "linked", websiteName, workspaceName: code.org_name };
}

class CodeUsed extends Error {}
