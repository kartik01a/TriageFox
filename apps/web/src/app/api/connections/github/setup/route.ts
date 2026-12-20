import { githubAuthorizeUrl } from "@triagefox/connectors";
import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import { env } from "@/lib/env";
import { managerGuard } from "@/lib/guards";
import { issueFlowCookie } from "@/lib/oauth-cookie";
import { appRedirect } from "@/lib/redirect";

const INSTALLATION = /^\d{1,20}$/;

/**
 * Step 2 of 3: GitHub sends the installer here with `installation_id`. GitHub warns that value can be
 * forged, so it is only remembered (short-lived cookie) and the person is sent to sign in to GitHub;
 * the worker then checks the installation is really theirs (ADR 0020).
 */
export async function GET(req: Request) {
  const url = new URL(req.url);
  const installationId = url.searchParams.get("installation_id");
  if (!installationId || !INSTALLATION.test(installationId))
    return appRedirect("/app/connections?error=github_failed");
  const guard = await managerGuard(req, { checkOrigin: false });
  if (!guard.ok) return appRedirect("/login?next=/app/connections");
  const clientId = env().GITHUB_APP_CLIENT_ID;
  if (!clientId) return appRedirect("/app/connections?error=github_not_configured");

  (await cookies()).set("tf_github_installation", installationId, {
    httpOnly: true,
    sameSite: "lax",
    secure: env().NODE_ENV === "production",
    path: "/",
    maxAge: 10 * 60,
  });
  const state = await issueFlowCookie("tf_github_state");
  return NextResponse.redirect(
    githubAuthorizeUrl({
      clientId,
      redirectUri: `${env().APP_URL}/api/connections/github/callback`,
      state,
    }),
  );
}
