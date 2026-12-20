import type { Metadata } from "next";
import Link from "next/link";
import { CrispConnect } from "@/components/app/crisp-connect";
import { StatusBadge } from "@/components/status-badge";
import { buttonVariants } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { cn } from "@/lib/cn";
import { type ConnectionView, listConnections } from "@/lib/connections";
import { env } from "@/lib/env";
import { requireWorkspace } from "@/lib/workspace";
import { ConnectionActions } from "./connection-actions";

export const metadata: Metadata = { title: "Connections" };

const ERRORS: Record<string, string> = {
  trello_not_configured: "Trello isn't set up on this server yet.",
  jira_not_configured: "Jira isn't set up on this server yet.",
  jira_denied: "Jira access was not granted. Connect again and choose Accept.",
  jira_state: "That Jira connection attempt expired or was invalid. Please try again.",
  jira_failed: "We couldn't finish connecting Jira. Please try again.",
  linear_not_configured: "Linear isn't set up on this server yet.",
  linear_denied: "Linear access was not granted. Connect again and choose Authorize.",
  linear_state: "That Linear connection attempt expired or was invalid. Please try again.",
  linear_failed:
    "We couldn't finish connecting Linear. Connecting needs a Linear workspace admin; please try again or ask an admin.",
  github_not_configured: "GitHub isn't set up on this server yet.",
  github_denied: "GitHub sign-in was not completed. Connect again to finish.",
  github_state: "That GitHub connection attempt expired or was invalid. Please try again.",
  github_failed:
    "We couldn't finish connecting GitHub. Make sure you sign in with an account that can see the installation, then try again.",
  slack_not_configured: "Slack isn't set up on this server yet.",
  slack_denied: "Slack access was not granted. Connect again and choose Allow.",
  slack_state: "That Slack connection attempt expired or was invalid. Please try again.",
  slack_failed: "We couldn't finish connecting Slack. Please try again.",
  forbidden: "Only workspace owners and admins can connect tools.",
  inbox_limit:
    "Your plan's connected inboxes are all in use. Upgrade on the Billing page to connect another.",
};

function connectionLabel(c: ConnectionView) {
  const m = c.metadata as Record<string, string | undefined>;
  if (c.provider === "trello") return m.username ? `@${m.username}` : "Trello account";
  if (c.provider === "jira") return m.siteName ?? "Jira site";
  if (c.provider === "linear") return m.workspaceName ?? "Linear workspace";
  if (c.provider === "github") return m.account ? `@${m.account}` : "GitHub installation";
  if (c.provider === "slack") return m.teamName ?? "Slack workspace";
  if (c.provider === "discord") return m.webhookName ?? "Discord channel";
  if (c.provider === "chatwoot") return m.accountName ?? "Chatwoot account";
  return m.websiteName ?? m.websiteId ?? "Crisp website";
}

function targetSummary(c: ConnectionView) {
  const d = (c.metadata as { defaults?: Record<string, string> }).defaults;
  if (c.provider === "chatwoot") {
    const ids = (c.metadata as { inboxIds?: number[] | null }).inboxIds;
    return ids?.length
      ? `Watching ${ids.length} ${ids.length === 1 ? "inbox" : "inboxes"}`
      : "Watching all inboxes";
  }
  if (!d) return c.provider === "crisp" ? null : "No target chosen yet";
  const from =
    Number(d.minPriority ?? 1) > 1 ? ` · P${d.minPriority} and above` : " · every ticket";
  if (c.provider === "slack")
    return d.channelName ? `Channel #${d.channelName}${from}` : "No channel chosen yet";
  if (c.provider === "discord")
    return `${d.channelType === "text" ? "Text" : "Forum"} channel${from}`;
  if (c.provider === "trello") return `${d.boardName} › ${d.listName}`;
  if (c.provider === "jira") return `Project ${d.projectName} (${d.projectKey})`;
  if (c.provider === "linear")
    return `Team ${d.teamName}${d.projectName ? ` › ${d.projectName}` : ""}${d.stateName ? ` · starts in ${d.stateName}` : ""}`;
  if (c.provider === "github")
    return `Repository ${d.fullName}${d.public ? " (public: issues are visible to anyone)" : ""}`;
  return null;
}

export default async function ConnectionsPage({
  searchParams,
}: {
  searchParams: Promise<{ error?: string; disconnected?: string }>;
}) {
  const { workspace, canManage } = await requireWorkspace();
  const { error, disconnected } = await searchParams;
  const all = await listConnections(workspace.id);
  const e = env();
  const providers = [
    {
      key: "crisp" as const,
      name: "Crisp",
      role: "Where customers chat",
      blurb:
        "Get a one-time code here, then paste it into the TriageFox plugin's settings when you install it in Crisp.",
      connectHref: null as string | null,
      enabled: true,
    },
    {
      key: "chatwoot" as const,
      name: "Chatwoot",
      role: "Where customers chat",
      blurb:
        "Paste an access token from a Chatwoot administrator (we suggest a separate “TriageFox” user). Works with Chatwoot Cloud and self-hosted Chatwoot 4.11+.",
      connectHref: "/app/connections/chatwoot",
      enabled: !!e.HOOK_SECRETS_KEY,
    },
    {
      key: "trello" as const,
      name: "Trello",
      role: "Create cards",
      blurb: "Approve access on Trello. You'll then choose the board and list for new cards.",
      connectHref: "/api/connections/trello/start",
      enabled: !!e.TRELLO_API_KEY,
    },
    {
      key: "jira" as const,
      name: "Jira Cloud",
      role: "Create issues",
      blurb:
        "Approve access on Atlassian. You'll then choose the project and map issue types and priorities.",
      connectHref: "/api/connections/jira/start",
      enabled: !!e.ATLASSIAN_CLIENT_ID,
    },
    {
      key: "linear" as const,
      name: "Linear",
      role: "Create issues",
      blurb:
        "A Linear workspace admin approves access; issues then appear as created by TriageFox. You'll choose the team, and optionally a project and starting state.",
      connectHref: "/api/connections/linear/start",
      enabled: !!e.LINEAR_CLIENT_ID,
    },
    {
      key: "github" as const,
      name: "GitHub Issues",
      role: "Create issues",
      blurb:
        "Install the TriageFox app on the repositories you choose, then sign in to GitHub once to confirm. Issues appear as created by TriageFox.",
      connectHref: "/api/connections/github/start",
      enabled: !!(e.GITHUB_APP_SLUG && e.GITHUB_APP_CLIENT_ID),
    },
    {
      key: "slack" as const,
      name: "Slack",
      role: "Post tickets in a channel",
      blurb:
        "Add TriageFox to your Slack workspace, then choose the channel. Each ticket becomes a message; follow-ups go in its thread.",
      connectHref: "/api/connections/slack/start",
      enabled: !!e.SLACK_CLIENT_ID,
    },
    {
      key: "discord" as const,
      name: "Discord",
      role: "Post tickets in a channel",
      blurb:
        "Paste a channel webhook address from your Discord server. In a forum channel each ticket becomes its own post.",
      connectHref: "/app/connections/discord",
      enabled: true,
    },
  ];

  return (
    <div className="space-y-8">
      <div>
        <h1 className="text-2xl font-bold tracking-tight">Connections</h1>
        <p className="mt-1 text-muted-foreground">
          Connect where chats come from and where tickets should go.
        </p>
      </div>

      {error && (
        <p className="rounded-lg bg-danger/10 px-4 py-3 text-sm text-danger" role="alert">
          {ERRORS[error] ?? "Something went wrong."}
        </p>
      )}
      {disconnected && (
        <p className="rounded-lg bg-muted px-4 py-3 text-sm" role="status">
          Disconnected.
        </p>
      )}
      {!canManage && (
        <p className="rounded-lg bg-muted px-4 py-3 text-sm">
          Only owners and admins can add or change connections.
        </p>
      )}

      {providers
        // Linear, GitHub, Slack and Chatwoot are optional and newer: hide them on servers that haven't set them up.
        .filter((p) => !["linear", "github", "slack", "chatwoot"].includes(p.key) || p.enabled)
        .map((p) => {
          const mine = all.filter((c) => c.provider === p.key);
          return (
            <section key={p.key} aria-labelledby={`${p.key}-title`} className="space-y-3">
              <div className="flex flex-wrap items-end justify-between gap-3">
                <div>
                  <h2 id={`${p.key}-title`} className="text-lg font-semibold">
                    {p.name}{" "}
                    <span className="text-sm font-normal text-muted-foreground">· {p.role}</span>
                  </h2>
                  <p className="max-w-xl text-sm text-muted-foreground">{p.blurb}</p>
                </div>
                {canManage && p.connectHref && (
                  // A full page navigation (not client routing): it leaves for the provider's consent screen.
                  <a
                    href={p.enabled ? p.connectHref : undefined}
                    aria-disabled={!p.enabled}
                    className={cn(
                      buttonVariants({ variant: mine.length ? "outline" : "primary", size: "sm" }),
                      !p.enabled && "pointer-events-none opacity-50",
                    )}
                  >
                    {mine.length ? `Connect another ${p.name}` : `Connect ${p.name}`}
                  </a>
                )}
              </div>
              {canManage && p.key === "crisp" && (
                <CrispConnect
                  cta={mine.length ? "Connect another Crisp website" : "Connect Crisp"}
                />
              )}
              {!p.enabled && (
                <p className="text-sm text-muted-foreground">
                  Not configured on this server. See the setup guide.
                </p>
              )}
              {mine.length === 0 ? (
                <Card className="text-sm text-muted-foreground">Not connected yet.</Card>
              ) : (
                mine.map((c) => (
                  <Card key={c.id} className="space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-3">
                      <div className="min-w-0">
                        <p className="truncate font-medium">{connectionLabel(c)}</p>
                        <p className="text-sm text-muted-foreground">{targetSummary(c)}</p>
                      </div>
                      <div className="flex items-center gap-3">
                        <StatusBadge status={c.status} />
                        {c.status === "active" && p.key !== "crisp" && (
                          <Link
                            href={`/app/connections/${c.id}`}
                            className="text-sm font-medium text-primary hover:underline"
                          >
                            {p.key === "chatwoot"
                              ? "Inboxes"
                              : c.metadata.defaults
                                ? p.key === "trello"
                                  ? "Board, list & labels"
                                  : p.key === "linear"
                                    ? "Team & labels"
                                    : p.key === "github"
                                      ? "Repository & labels"
                                      : p.key === "slack" || p.key === "discord"
                                        ? "Channel settings"
                                        : "Project, mappings & labels"
                                : "Choose target"}
                          </Link>
                        )}
                        {c.status !== "active" && canManage && p.connectHref && p.enabled && (
                          // Same consent flow as connecting; the old, broken connection can be removed afterwards.
                          <a
                            href={
                              p.key === "chatwoot"
                                ? `/app/connections/chatwoot?reconnect=${c.id}`
                                : p.key === "discord"
                                  ? "/app/connections/discord"
                                  : p.connectHref
                            }
                            className="text-sm font-medium text-primary hover:underline"
                          >
                            Reconnect
                          </a>
                        )}
                      </div>
                    </div>
                    {c.statusDetail && c.status !== "active" && (
                      <p className="text-sm text-danger" role="alert">
                        {c.statusDetail}
                      </p>
                    )}
                    {canManage && <ConnectionActions id={c.id} label={connectionLabel(c)} />}
                  </Card>
                ))
              )}
            </section>
          );
        })}
    </div>
  );
}
