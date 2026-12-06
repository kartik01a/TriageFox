import { and, eq, schema, withOrg } from "@triagefox/db";
import { z } from "zod";
import { audit, getConnectionView } from "@/lib/connections";
import { db } from "@/lib/db";
import { json, managerGuard, rpcErrorResponse } from "@/lib/guards";
import { rpc } from "@/lib/rpc";

type Params = { params: Promise<{ id: string }> };

async function chatwootConnection(req: Request, params: Params["params"]) {
  const guard = await managerGuard(req, { checkOrigin: req.method !== "GET" });
  if (!guard.ok) return { response: guard.response } as const;
  const id = z.uuid().safeParse((await params).id);
  if (!id.success) return { response: json({ ok: false, error: "Not found." }, 404) } as const;
  const orgId = guard.ctx.workspace.id;
  const conn = await getConnectionView(orgId, id.data);
  if (!conn || conn.provider !== "chatwoot")
    return { response: json({ ok: false, error: "Not found." }, 404) } as const;
  return { orgId, conn, userId: guard.ctx.session.user.id } as const;
}

/** The Chatwoot account's inboxes and which of them TriageFox watches (null = all). */
export async function GET(req: Request, { params }: Params) {
  const c = await chatwootConnection(req, params);
  if ("response" in c) return c.response;
  try {
    const { inboxes } = await rpc().call("chatwoot.inboxes", {
      orgId: c.orgId,
      connectionId: c.conn.id,
    });
    const selected = Array.isArray(c.conn.metadata.inboxIds)
      ? (c.conn.metadata.inboxIds as number[])
      : null;
    return json({ ok: true, inboxes, selected });
  } catch (err) {
    return rpcErrorResponse(err);
  }
}

const body = z.object({
  inboxIds: z.array(z.number().int().positive()).min(1).max(500).nullable(),
});

export async function PUT(req: Request, { params }: Params) {
  const c = await chatwootConnection(req, params);
  if ("response" in c) return c.response;
  const input = body.safeParse(await req.json().catch(() => null));
  if (!input.success) return json({ ok: false, error: "Choose at least one inbox." }, 400);
  const inboxIds = input.data.inboxIds
    ? [...new Set(input.data.inboxIds)].sort((a, b) => a - b)
    : null;
  await withOrg(db(), c.orgId, async (tx) => {
    const [row] = await tx
      .select({ metadata: schema.connections.metadata })
      .from(schema.connections)
      .where(and(eq(schema.connections.id, c.conn.id), eq(schema.connections.orgId, c.orgId)));
    await tx
      .update(schema.connections)
      .set({ metadata: { ...(row?.metadata ?? {}), inboxIds } })
      .where(and(eq(schema.connections.id, c.conn.id), eq(schema.connections.orgId, c.orgId)));
  });
  await audit({
    orgId: c.orgId,
    actorUserId: c.userId,
    action: "connection.inboxes_updated",
    target: c.conn.id,
    metadata: { provider: "chatwoot", inboxes: inboxIds?.length ?? "all" },
  });
  return json({ ok: true, selected: inboxIds });
}
