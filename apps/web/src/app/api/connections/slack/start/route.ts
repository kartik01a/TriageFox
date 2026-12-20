import { slackAuthorizeUrl } from "@triagefox/connectors";
import { NextResponse } from "next/server";
import { env } from "@/lib/env";
import { managerGuard } from "@/lib/guards";
import { issueFlowCookie } from "@/lib/oauth-cookie";
import { appRedirect } from "@/lib/redirect";

export async function GET(req: Request) {
  const guard = await managerGuard(req, { checkOrigin: false });
  if (!guard.ok) return appRedirect("/login?next=/app/connections");
  const clientId = env().SLACK_CLIENT_ID;
  if (!clientId) return appRedirect("/app/connections?error=slack_not_configured");
  const state = await issueFlowCookie("tf_slack_state");
  return NextResponse.redirect(
    slackAuthorizeUrl({
      clientId,
      redirectUri: `${env().APP_URL}/api/connections/slack/callback`,
      state,
    }),
  );
}
