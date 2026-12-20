import type { Metadata } from "next";
import Link from "next/link";
import { Card } from "@/components/ui/card";
import { requireWorkspace } from "@/lib/workspace";
import { DiscordForm } from "./discord-form";

export const metadata: Metadata = { title: "Connect Discord" };

export default async function DiscordConnectPage() {
  const { canManage } = await requireWorkspace();
  return (
    <div className="mx-auto max-w-2xl space-y-6">
      <Link href="/app/connections" className="text-sm font-medium text-primary hover:underline">
        ← Connections
      </Link>
      <div>
        <h1 className="text-2xl font-bold tracking-tight">Connect Discord</h1>
        <p className="mt-1 text-muted-foreground">
          TriageFox posts each ticket in a Discord channel, with its priority, description and the
          customer's screenshots. It needs no bot: you give it the address of a channel webhook.
        </p>
      </div>
      {!canManage ? (
        <Card className="text-sm text-muted-foreground">
          Only workspace owners and admins can connect tools.
        </Card>
      ) : (
        <>
          <Card className="space-y-3 text-sm">
            <h2 className="font-semibold">Before you start</h2>
            <ol className="list-decimal space-y-2 pl-5 text-muted-foreground">
              <li>
                Pick the channel. A <strong>forum channel</strong> works best: each ticket becomes
                its own post, and follow-ups go inside it. A text channel also works.
              </li>
              <li>
                In Discord, open the channel's settings (the gear next to its name), then{" "}
                <strong>Integrations → Webhooks → New Webhook</strong>. Name it “TriageFox” and
                choose <strong>Copy Webhook URL</strong>.
              </li>
              <li>Paste the address below. TriageFox posts a short test message to check it.</li>
            </ol>
            <p className="text-muted-foreground">
              Anyone with the address can post in that channel, so treat it like a password. It is
              encrypted as soon as it arrives and is never shown again.
            </p>
          </Card>
          <Card>
            <DiscordForm />
          </Card>
        </>
      )}
    </div>
  );
}
