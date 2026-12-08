import type { Metadata } from "next";
import Link from "next/link";
import { z } from "zod";
import { Card } from "@/components/ui/card";
import { getConnectionView } from "@/lib/connections";
import { env } from "@/lib/env";
import { requireWorkspace } from "@/lib/workspace";
import { ChatwootForm } from "./chatwoot-form";

export const metadata: Metadata = { title: "Connect Chatwoot" };

export default async function ChatwootConnectPage({
  searchParams,
}: {
  searchParams: Promise<{ reconnect?: string }>;
}) {
  const { workspace, canManage } = await requireWorkspace();
  const e = env();
  const reconnectId = z.uuid().safeParse((await searchParams).reconnect);
  const existing = reconnectId.success
    ? await getConnectionView(workspace.id, reconnectId.data)
    : null;
  const reconnect =
    existing?.provider === "chatwoot"
      ? {
          id: existing.id,
          baseUrl: String(existing.metadata.baseUrl ?? ""),
          accountId: String(existing.metadata.accountId ?? ""),
        }
      : null;

  return (
    <div className="mx-auto max-w-2xl space-y-6">
      <Link href="/app/connections" className="text-sm font-medium text-primary hover:underline">
        ← Connections
      </Link>
      <div>
        <h1 className="text-2xl font-bold tracking-tight">
          {reconnect ? "Reconnect Chatwoot" : "Connect Chatwoot"}
        </h1>
        <p className="mt-1 text-muted-foreground">
          TriageFox reads new conversations in your Chatwoot inboxes and turns real issues into
          tickets. Chatwoot Cloud and self-hosted Chatwoot 4.11 or newer both work.
        </p>
      </div>

      {!e.HOOK_SECRETS_KEY ? (
        <Card className="text-sm text-muted-foreground">
          Chatwoot isn't set up on this server yet. See the setup guide.
        </Card>
      ) : !canManage ? (
        <Card className="text-sm text-muted-foreground">
          Only workspace owners and admins can connect tools.
        </Card>
      ) : (
        <>
          <Card className="space-y-3 text-sm">
            <h2 className="font-semibold">Before you start</h2>
            <ol className="list-decimal space-y-2 pl-5 text-muted-foreground">
              <li>
                In Chatwoot, open <strong>Settings → Agents</strong> and add a user called
                “TriageFox” with the <strong>Administrator</strong> role. TriageFox needs that role
                to add its webhook. An administrator's own token also works, but a separate user
                keeps working when people leave.
              </li>
              <li>
                Sign in as that user, open <strong>Profile settings</strong> and copy the{" "}
                <strong>Access Token</strong>. On Chatwoot Cloud, access tokens need a paid plan.
              </li>
              <li>
                Your account number is in the Chatwoot address bar:{" "}
                <code className="rounded bg-muted px-1">/app/accounts/123/…</code>
              </li>
            </ol>
            <p className="text-muted-foreground">
              The token is encrypted as soon as it arrives and is never shown again. TriageFox does
              not store your conversations; it reads them when there is something new.
            </p>
          </Card>
          <Card>
            <ChatwootForm reconnect={reconnect} selfhost={e.APP_MODE === "selfhost"} />
          </Card>
        </>
      )}
    </div>
  );
}
