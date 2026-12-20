import { z } from "zod";
import { getConnectionView } from "@/lib/connections";
import { json, managerGuard, rpcErrorResponse } from "@/lib/guards";
import { rpc } from "@/lib/rpc";

type Params = { params: Promise<{ id: string }> };

/** Sends "TriageFox is connected" to a Slack or Discord connection's channel (ADR 0020). */
export async function POST(req: Request, { params }: Params) {
  const guard = await managerGuard(req);
  if (!guard.ok) return guard.response;
  const id = z.uuid().safeParse((await params).id);
  const orgId = guard.ctx.workspace.id;
  const conn = id.success ? await getConnectionView(orgId, id.data) : null;
  if (!conn || (conn.provider !== "slack" && conn.provider !== "discord"))
    return json({ ok: false, error: "Not found." }, 404);
  try {
    await rpc().call("destination.test", { orgId, connectionId: conn.id });
    return json({ ok: true });
  } catch (err) {
    return rpcErrorResponse(err);
  }
}
