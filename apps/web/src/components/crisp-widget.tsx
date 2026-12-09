import { headers } from "next/headers";
import Script from "next/script";
import { crispTokenId } from "@/lib/crisp-token";
import { env } from "@/lib/env";
import { scriptJson } from "@/lib/script-json";
import { getSession } from "@/lib/session";

/**
 * Support chat widget (docs/own-support.md). Rendered only when SUPPORT_CRISP_WEBSITE_ID is set.
 * Uses the per-request CSP nonce from src/proxy.ts. A signed-in person gets their own conversation
 * (CRISP_TOKEN_ID, see setCrispUser); a visitor gets an anonymous one. Keeps any commands already queued
 * (CrispIdentitySync can run first inside the app), so the signed-in person's email and name are not wiped.
 */
export async function CrispWidget() {
  const websiteId = env().SUPPORT_CRISP_WEBSITE_ID;
  if (!websiteId || !/^[0-9a-f-]{36}$/i.test(websiteId)) return null;
  const nonce = (await headers()).get("x-nonce") ?? undefined;
  const session = await getSession().catch(() => null);
  const token = session
    ? `window.CRISP_TOKEN_ID=${scriptJson(crispTokenId(session.user.id))};`
    : "";
  return (
    <Script id="crisp-widget" nonce={nonce} strategy="afterInteractive">
      {`window.$crisp=window.$crisp||[];window.CRISP_WEBSITE_ID=${scriptJson(websiteId)};${token}(function(){var d=document;var s=d.createElement("script");s.src="https://client.crisp.chat/l.js";s.async=1;${nonce ? `s.nonce=${scriptJson(nonce)};` : ""}d.getElementsByTagName("head")[0].appendChild(s);})();`}
    </Script>
  );
}
