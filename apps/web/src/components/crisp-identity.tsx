import { createHmac } from "node:crypto";
import { headers } from "next/headers";
import Script from "next/script";
import { env } from "@/lib/env";
import { scriptJson } from "@/lib/script-json";

/**
 * Tells the support chat who is signed in, so they are not asked for their email. With CRISP_IDENTITY_SECRET set,
 * our server also signs the email (Crisp identity verification, HMAC-SHA256), so the inbox can tell a genuine
 * signed-in customer from someone who merely typed an address; without it the email is sent unsigned and shows as
 * unverified, which is the safe side for refund or account requests. Rendered inside the app only.
 */
export async function CrispIdentity({
  email,
  name,
  workspaceId,
  workspaceName,
}: {
  email: string;
  name: string;
  workspaceId: string;
  workspaceName: string;
}) {
  const { CRISP_IDENTITY_SECRET: secret, SUPPORT_CRISP_WEBSITE_ID } = env();
  if (!SUPPORT_CRISP_WEBSITE_ID) return null;
  const signature = secret ? createHmac("sha256", secret).update(email).digest("hex") : null;
  const nonce = (await headers()).get("x-nonce") ?? undefined;
  const data = { email, signature, name, workspace_id: workspaceId, workspace: workspaceName };
  return (
    <Script id="crisp-identity" nonce={nonce} strategy="afterInteractive">
      {`window.$crisp=window.$crisp||[];var d=${scriptJson(data)};$crisp.push(["set","user:email",d.signature?[d.email,d.signature]:[d.email]]);$crisp.push(["set","user:nickname",[d.name]]);$crisp.push(["set","session:data",[[["workspace_id",d.workspace_id],["workspace",d.workspace],["page",location.pathname]]]]);`}
    </Script>
  );
}
