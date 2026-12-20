import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { z } from "zod";
import { StatusBadge } from "@/components/status-badge";
import { Card } from "@/components/ui/card";
import { getConnectionView } from "@/lib/connections";
import { env } from "@/lib/env";
import { requireWorkspace } from "@/lib/workspace";
import { ConnectionActions } from "../connection-actions";
import { ChannelSettings } from "./channel-settings";
import { ChatwootInboxes } from "./chatwoot-inboxes";
import { GitHubPicker } from "./github-picker";
import { JiraPicker } from "./jira-picker";
import { LabelSettings } from "./label-settings";
import { LinearPicker } from "./linear-picker";
import { TrelloPicker } from "./trello-picker";

export const metadata: Metadata = { title: "Connection" };

export default async function ConnectionPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ connected?: string }>;
}) {
  const { workspace, canManage } = await requireWorkspace();
  const id = z.uuid().safeParse((await params).id);
  if (!id.success) notFound();
  const conn = await getConnectionView(workspace.id, id.data);
  if (!conn) notFound();
  const { connected } = await searchParams;
  const meta = conn.metadata as {
    username?: string;
    siteName?: string;
    workspaceName?: string;
    websiteName?: string;
    websiteId?: string;
    accountName?: string;
    account?: string;
    installationId?: string;
    accountType?: string;
    teamName?: string;
    webhookName?: string;
    channelType?: string;
    sites?: { id: string; name: string; url: string }[];
    defaults?: Record<string, unknown>;
  };
  const title =
    conn.provider === "trello"
      ? `Trello${meta.username ? ` · @${meta.username}` : ""}`
      : conn.provider === "jira"
        ? `Jira · ${meta.siteName ?? ""}`
        : conn.provider === "linear"
          ? `Linear · ${meta.workspaceName ?? ""}`
          : conn.provider === "github"
            ? `GitHub · @${meta.account ?? ""}`
            : conn.provider === "slack"
              ? `Slack · ${meta.teamName ?? ""}`
              : conn.provider === "discord"
                ? `Discord · ${meta.webhookName ?? "webhook"}`
                : conn.provider === "chatwoot"
                  ? `Chatwoot · ${meta.accountName ?? ""}`
                  : `Crisp · ${meta.websiteName ?? meta.websiteId ?? ""}`;
  const d = meta.defaults as
    | {
        boardId?: string;
        listId?: string;
        cloudId?: string;
        projectKey?: string;
        issueTypeMap?: Record<string, string>;
        priorityMap?: Record<string, string>;
        teamId?: string;
        stateId?: string;
        projectId?: string;
        repo?: string;
        fullName?: string;
        publicConfirmed?: boolean;
        channelId?: string;
        minPriority?: number;
      }
    | undefined;
  const slug = env().GITHUB_APP_SLUG;
  // GitHub's own page for this installation, where repositories are added or removed.
  const githubManageUrl =
    conn.provider === "github" && meta.installationId
      ? meta.accountType === "Organization"
        ? `https://github.com/organizations/${encodeURIComponent(meta.account ?? "")}/settings/installations/${meta.installationId}`
        : `https://github.com/settings/installations/${meta.installationId}`
      : slug
        ? `https://github.com/apps/${slug}/installations/new`
        : null;

  return (
    <div className="space-y-6">
      <Link href="/app/connections" className="text-sm font-medium text-primary hover:underline">
        ← Connections
      </Link>
      <div className="flex flex-wrap items-center gap-3">
        <h1 className="text-2xl font-bold tracking-tight">{title}</h1>
        <StatusBadge status={conn.status} />
      </div>
      {connected && (
        <p className="rounded-lg bg-success/10 px-4 py-3 text-sm text-success" role="status">
          Connected.{" "}
          {conn.provider === "crisp"
            ? "Chats from this website can now feed an automation."
            : conn.provider === "chatwoot"
              ? "Choose which inboxes TriageFox should watch, then finish the setup steps."
              : conn.provider === "discord"
                ? "A test message was posted in the channel. Choose which tickets it should get."
                : conn.provider === "slack"
                  ? "Next, choose the channel new tickets should be posted in."
                  : "Next, choose where new tickets should go."}
        </p>
      )}
      {conn.statusDetail && conn.status !== "active" && (
        <p className="rounded-lg bg-danger/10 px-4 py-3 text-sm text-danger" role="alert">
          {conn.statusDetail}
        </p>
      )}

      {canManage && conn.status === "active" && conn.provider === "trello" && (
        <Card>
          <h2 className="mb-4 font-semibold">Where should new cards go?</h2>
          <TrelloPicker
            id={conn.id}
            current={d?.boardId && d.listId ? { boardId: d.boardId, listId: d.listId } : undefined}
          />
        </Card>
      )}
      {canManage && conn.status === "active" && conn.provider === "jira" && (
        <Card>
          <h2 className="mb-4 font-semibold">Where should new issues go?</h2>
          <JiraPicker id={conn.id} sites={meta.sites ?? []} current={d} />
        </Card>
      )}

      {canManage && conn.status === "active" && conn.provider === "chatwoot" && (
        <Card>
          <h2 className="mb-1 font-semibold">Which inboxes should TriageFox watch?</h2>
          <p className="mb-4 text-sm text-muted-foreground">
            Conversations in other inboxes are ignored.
          </p>
          <ChatwootInboxes id={conn.id} />
        </Card>
      )}
      {canManage && conn.status !== "active" && conn.provider === "chatwoot" && (
        <Link
          href={`/app/connections/chatwoot?reconnect=${conn.id}`}
          className="inline-block text-sm font-medium text-primary hover:underline"
        >
          Reconnect with a new access token
        </Link>
      )}

      {canManage && conn.status === "active" && conn.provider === "linear" && (
        <Card>
          <h2 className="mb-4 font-semibold">Where should new issues go?</h2>
          <LinearPicker id={conn.id} current={d} />
        </Card>
      )}

      {canManage && conn.status === "active" && conn.provider === "github" && (
        <Card>
          <h2 className="mb-4 font-semibold">Where should new issues go?</h2>
          <GitHubPicker id={conn.id} current={d} manageUrl={githubManageUrl} />
        </Card>
      )}

      {canManage &&
        conn.status === "active" &&
        (conn.provider === "slack" || conn.provider === "discord") && (
          <Card>
            <h2 className="mb-1 font-semibold">
              {conn.provider === "slack" ? "Where should tickets be posted?" : "Which tickets?"}
            </h2>
            <p className="mb-4 text-sm text-muted-foreground">
              Each ticket is posted as a message with its priority, type, description and the
              customer's screenshots.{" "}
              {conn.provider === "slack" || meta.channelType !== "text"
                ? "Follow-ups and new reports go in its thread."
                : "Follow-ups are posted as new messages that link to the ticket."}
            </p>
            <ChannelSettings id={conn.id} provider={conn.provider} current={d} />
          </Card>
        )}

      {canManage &&
        conn.status === "active" &&
        ((conn.provider === "trello" && d?.boardId) ||
          (conn.provider === "github" && d?.repo) ||
          (conn.provider === "jira" && d?.projectKey) ||
          (conn.provider === "linear" && d?.teamId)) && (
          <Card>
            <h2 className="mb-1 font-semibold">Labels</h2>
            <LabelSettings
              id={conn.id}
              provider={conn.provider as "trello" | "jira" | "linear" | "github"}
            />
          </Card>
        )}

      {canManage && <ConnectionActions id={conn.id} label={title} redirectAfterDelete />}
    </div>
  );
}
