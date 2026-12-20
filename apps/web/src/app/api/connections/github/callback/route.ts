import { audit, createPendingConnection } from "@/lib/connections";
import { managerGuard } from "@/lib/guards";
import { constantTimeEqual, takeFlowCookie } from "@/lib/oauth-cookie";
import { appRedirect } from "@/lib/redirect";
import { rpc } from "@/lib/rpc";

const CODE = /^[A-Za-z0-9_\-.~]{10,256}$/;
const INSTALLATION = /^\d{1,20}$/;

/** Step 3 of 3: back from GitHub's sign-in. The worker confirms the installation belongs to this person. */
export async function GET(req: Request) {
  const url = new URL(req.url);
  const expected = await takeFlowCookie("tf_github_state");
  const installationId = await takeFlowCookie("tf_github_installation");
  const state = url.searchParams.get("state");
  const code = url.searchParams.get("code");

  if (url.searchParams.get("error")) return appRedirect("/app/connections?error=github_denied");
  // Anti-forgery: the state we issued must come back unchanged.
  if (!expected || !state || !constantTimeEqual(expected, state))
    return appRedirect("/app/connections?error=github_state");
  if (!code || !CODE.test(code) || !installationId || !INSTALLATION.test(installationId))
    return appRedirect("/app/connections?error=github_failed");

  const guard = await managerGuard(req, { checkOrigin: false });
  if (!guard.ok) return appRedirect("/login?next=/app/connections");
  const { ctx } = guard;
  const orgId = ctx.workspace.id;

  // The one-time code is sealed for the worker; the app's keys never reach this app.
  const connectionId = await createPendingConnection({
    orgId,
    userId: ctx.session.user.id,
    provider: "github",
    authType: "github_app",
    credentials: { code, installationId },
  });
  try {
    await rpc().call("github.complete", { orgId, connectionId }, { timeoutMs: 30_000 });
  } catch {
    return appRedirect("/app/connections?error=github_failed");
  }
  await audit({
    orgId,
    actorUserId: ctx.session.user.id,
    action: "connection.created",
    target: connectionId,
    metadata: { provider: "github" },
  });
  return appRedirect(`/app/connections/${connectionId}?connected=github`);
}
