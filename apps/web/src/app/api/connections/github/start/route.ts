import { githubInstallUrl } from "@triagefox/connectors";
import { NextResponse } from "next/server";
import { env } from "@/lib/env";
import { managerGuard } from "@/lib/guards";
import { appRedirect } from "@/lib/redirect";

/** Step 1 of 3 (ADR 0020): GitHub's page to install the TriageFox app on chosen repositories. */
export async function GET(req: Request) {
  const guard = await managerGuard(req, { checkOrigin: false });
  if (!guard.ok) return appRedirect("/login?next=/app/connections");
  const slug = env().GITHUB_APP_SLUG;
  if (!slug || !env().GITHUB_APP_CLIENT_ID)
    return appRedirect("/app/connections?error=github_not_configured");
  return NextResponse.redirect(githubInstallUrl(slug));
}
