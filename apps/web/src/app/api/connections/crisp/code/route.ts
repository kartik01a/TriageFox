import { randomBytes } from "node:crypto";
import { checkInboxLimit } from "@triagefox/billing";
import {
  generateCrispLinkCode,
  hashCrispLinkCode,
  normalizeCrispLinkCode,
} from "@triagefox/connectors";
import { and, eq, isNull, schema, withOrg } from "@triagefox/db";
import { billingEnabled } from "@/lib/billing";
import { db } from "@/lib/db";
import { json, managerGuard } from "@/lib/guards";

const CODE_TTL_MS = 30 * 60 * 1000;

/**
 * A one-time code the owner types into the TriageFox plugin's settings while installing it in Crisp
 * (ADR 0019). Shown once; only its hash is kept. A new code replaces any unused earlier one.
 */
export async function POST(req: Request) {
  const guard = await managerGuard(req);
  if (!guard.ok) return guard.response;
  const orgId = guard.ctx.workspace.id;
  if (billingEnabled() && !(await checkInboxLimit(db(), orgId)).ok)
    return json(
      {
        ok: false,
        error: "Your plan's connected inboxes are all in use. Upgrade on the Billing page.",
      },
      402,
    );
  const code = generateCrispLinkCode((n) => randomBytes(n));
  const normalized = normalizeCrispLinkCode(code);
  if (!normalized) throw new Error("generated an invalid link code");
  const expiresAt = new Date(Date.now() + CODE_TTL_MS);
  await withOrg(db(), orgId, async (tx) => {
    await tx
      .delete(schema.crispLinkCodes)
      .where(and(eq(schema.crispLinkCodes.orgId, orgId), isNull(schema.crispLinkCodes.usedAt)));
    await tx.insert(schema.crispLinkCodes).values({
      orgId,
      codeHash: hashCrispLinkCode(normalized),
      createdBy: guard.ctx.session.user.id,
      expiresAt,
    });
  });
  return json({ ok: true, code, expiresAt: expiresAt.toISOString() });
}
