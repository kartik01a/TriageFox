import { CRISP_WEBSITE_ID } from "@triagefox/connectors";
import { NextResponse } from "next/server";
import { env } from "@/lib/env";
import { ipFromHeaders } from "@/lib/ip";
import { logger } from "@/lib/logger";
import { createRateLimiter } from "@/lib/rate-limit";
import { rpc } from "@/lib/rpc";

const byIp = createRateLimiter({ limit: 10, windowMs: 60_000 });
const byWebsite = createRateLimiter({ limit: 10, windowMs: 60_000 });

/**
 * The code form on our settings page inside Crisp posts here (ADR 0019). It runs inside Crisp's
 * sandboxed iframe: no cookies, and the browser may send `Origin: null`, so there is no same-origin
 * check. It needs none: nothing is done on a session's behalf. Crisp's per-website token proves which
 * website, and the one-time code proves which workspace. The answer goes back to the same page.
 */
export async function POST(req: Request) {
  const form = await req.formData().catch(() => null);
  const websiteId = String(form?.get("website_id") ?? "");
  const token = String(form?.get("token") ?? "");
  const code = String(form?.get("code") ?? "").slice(0, 40);
  const back = (result: string) => {
    const url = new URL("/crisp/link", env().APP_URL);
    url.searchParams.set("website_id", websiteId);
    url.searchParams.set("token", token);
    url.searchParams.set("result", result);
    return NextResponse.redirect(url, 303);
  };
  if (!CRISP_WEBSITE_ID.test(websiteId) || !token || token.length > 200)
    return NextResponse.json({ ok: false, error: "Invalid request." }, { status: 400 });
  if (!byIp.allow(ipFromHeaders(req.headers)) || !byWebsite.allow(websiteId)) return back("busy");
  try {
    const out = await rpc().call("crisp.linkWithCode", { websiteId, token, code });
    return back(out.status);
  } catch (err) {
    logger.error({ err: (err as Error).message }, "crisp link with code failed");
    return back("error");
  }
}
