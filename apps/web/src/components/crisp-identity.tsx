import { createHmac } from "node:crypto";
import { CrispIdentitySync } from "@/components/crisp-identity-sync";
import { crispTokenId } from "@/lib/crisp-token";
import { env } from "@/lib/env";

/**
 * Gives the signed-in person their own support chat (see setCrispUser) and tells it who they are, so they are not
 * asked for their email. With CRISP_IDENTITY_SECRET set, our server also signs the email (Crisp identity
 * verification, HMAC-SHA256), so the inbox can tell a genuine signed-in customer from someone who merely typed an
 * address; without it the email is sent unsigned and shows as unverified, which is the safe side for refund or
 * account requests. Rendered inside the app only.
 */
export async function CrispIdentity({
  userId,
  email,
  name,
  workspaceId,
  workspaceName,
}: {
  userId: string;
  email: string;
  name: string;
  workspaceId: string;
  workspaceName: string;
}) {
  const { CRISP_IDENTITY_SECRET: secret, SUPPORT_CRISP_WEBSITE_ID } = env();
  if (!SUPPORT_CRISP_WEBSITE_ID) return null;
  const signature = secret ? createHmac("sha256", secret).update(email).digest("hex") : null;
  return (
    <CrispIdentitySync
      data={{
        tokenId: crispTokenId(userId),
        email,
        signature,
        name,
        workspaceId,
        workspaceName,
      }}
    />
  );
}
