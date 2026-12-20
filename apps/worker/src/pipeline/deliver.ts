import {
  discordExternalId,
  discordMessageUrl,
  discordPostName,
  discordTicketPayload,
  githubExternalId,
  JiraClient,
  linearFileMarkdown,
  linearPriority,
  markdownToAdf,
  type SafeDownloadOptions,
  slackExternalId,
  slackTicketMessage,
} from "@triagefox/connectors";
import { and, eq, schema, withOrg } from "@triagefox/db";
import { type DeliverPayload, withLock } from "@triagefox/pipeline";
import {
  PROVIDER_NAMES,
  type Priority,
  TICKET_TYPE_LABELS,
  type TicketType,
} from "@triagefox/shared";
import { UnrecoverableError } from "bullmq";
import { type Ctx, openCredentials, updateConnection } from "../rpc/context";
import {
  discordHook,
  githubClient,
  jiraAccessToken,
  linearClient,
  slackClient,
  trello,
} from "../rpc/handlers";
import { addLinkToChatMessages, chatTicket, isChatDestination } from "./chat";
import {
  classify,
  dueIso,
  ensureGitHubLabels,
  ensureTrelloLabels,
  fileTools,
  githubBody,
  isLinkable,
  type JiraConfig,
  jiraLabels,
  linearCreateSetup,
  type TrelloConfig,
} from "./shared";
import type { SourceDeps } from "./sources";

const PROVIDER_LABEL = PROVIDER_NAMES;

type Issue = typeof schema.issues.$inferSelect;
type Destination = typeof schema.automationDestinations.$inferSelect;
type Connection = typeof schema.connections.$inferSelect;

export interface DeliverDeps extends SourceDeps {
  ctx: Ctx;
  /** Tests inject the file host / resolver here. */
  download?: Partial<SafeDownloadOptions>;
}

export function createDeliver(deps: DeliverDeps) {
  const { ctx } = deps;
  const { filesFor, download } = fileTools(deps);
  async function activity(
    p: DeliverPayload,
    automationId: string,
    threadId: string,
    kind: string,
    message: string,
    refs: Record<string, unknown> = {},
  ) {
    await withOrg(ctx.db, p.orgId, (tx) =>
      tx.insert(schema.activityLog).values({
        orgId: p.orgId,
        automationId,
        threadId,
        kind,
        message,
        refs: { issueId: p.issueId, destinationId: p.destinationId, ...refs },
      }),
    );
  }

  return async function deliver(p: DeliverPayload, opts: { finalAttempt?: boolean } = {}) {
    const [loaded] = await withOrg(ctx.db, p.orgId, (tx) =>
      tx
        .select({ issue: schema.issues, dest: schema.automationDestinations })
        .from(schema.issues)
        .innerJoin(
          schema.automationDestinations,
          and(
            eq(schema.automationDestinations.id, p.destinationId),
            eq(schema.automationDestinations.automationId, schema.issues.automationId),
          ),
        )
        .where(eq(schema.issues.id, p.issueId)),
    );
    if (!loaded || loaded.issue.status !== "active" || !loaded.dest.enabled) return;
    const { issue, dest } = loaded;

    const [thread] = await withOrg(ctx.db, p.orgId, (tx) =>
      tx.select().from(schema.threads).where(eq(schema.threads.id, issue.originThreadId)),
    );
    const [automation] = await withOrg(ctx.db, p.orgId, (tx) =>
      tx.select().from(schema.automations).where(eq(schema.automations.id, issue.automationId)),
    );
    const [connection] = await withOrg(ctx.db, p.orgId, (tx) =>
      tx.select().from(schema.connections).where(eq(schema.connections.id, dest.connectionId)),
    );
    const [source] = automation
      ? await withOrg(ctx.db, p.orgId, (tx) =>
          tx
            .select()
            .from(schema.connections)
            .where(eq(schema.connections.id, automation.sourceConnectionId)),
        )
      : [];
    if (!thread || !automation || !connection || !source) return;
    const say = (kind: string, message: string, refs?: Record<string, unknown>) =>
      activity(p, automation.id, thread.id, kind, message, refs);
    const where = PROVIDER_LABEL[connection.provider];

    await withLock(
      ctx.redis,
      `deliver:${p.issueId}:${p.destinationId}`,
      async () => {
        await withOrg(ctx.db, p.orgId, (tx) =>
          tx
            .insert(schema.destinationTickets)
            .values({ orgId: p.orgId, issueId: issue.id, destinationId: dest.id })
            .onConflictDoNothing(),
        );
        const [row] = await withOrg(ctx.db, p.orgId, (tx) =>
          tx
            .select()
            .from(schema.destinationTickets)
            .where(
              and(
                eq(schema.destinationTickets.issueId, issue.id),
                eq(schema.destinationTickets.destinationId, dest.id),
              ),
            ),
        );
        if (!row || row.status === "ok" || row.status === "broken" || row.externalId) return;

        const mark = (patch: Partial<typeof schema.destinationTickets.$inferInsert>) =>
          withOrg(ctx.db, p.orgId, (tx) =>
            tx
              .update(schema.destinationTickets)
              .set(patch)
              .where(eq(schema.destinationTickets.id, row.id)),
          );

        // A channel can be set to hear only about higher priorities (ADR 0020).
        if (
          (dest.config.kind === "slack" || dest.config.kind === "discord") &&
          issue.priority < dest.config.minPriority
        ) {
          await mark({ status: "skipped", lastError: null });
          await say(
            "delivery_skipped",
            `Not posted in ${where}: priority ${issue.priority} is below the channel's minimum (${dest.config.minPriority}).`,
          );
          return;
        }

        if (connection.status !== "active") {
          await mark({ status: "failed", lastError: `${where} needs to be reconnected.` });
          await say(
            "delivery_failed",
            `${where} is not connected, so the ticket was not sent. Reconnect it and retry.`,
          );
          return;
        }

        let created: { id: string; key: string | null; url: string };
        let afterCreate: (() => Promise<void>) | undefined;
        try {
          if (dest.config.kind === "trello") {
            const config = dest.config;
            const { token } = await openCredentials<{ token: string }>(ctx, connection);
            const client = trello(ctx, token);
            const labels = await ensureTrelloLabels(
              ctx,
              p.orgId,
              client,
              dest,
              config,
              issue.priority as Priority,
              issue.type as TicketType,
            );
            const card = await client.createCard({
              listId: config.listId,
              name: issue.title.slice(0, 250),
              desc: issue.bodyMd.slice(0, 16_000),
              due: dueIso(issue.dueDate),
              labelIds: [...new Set([labels.priority, labels.type])].filter(
                (id): id is string => !!id,
              ),
            });
            created = { id: card.id, key: null, url: card.shortUrl ?? card.url };
            afterCreate = async () => {
              const files = await filesFor(issue.attachmentIds, source, thread.sourceId);
              for (const f of files) {
                try {
                  await client.uploadAttachment(card.id, await download(f.url), f.name);
                } catch (err) {
                  if (!isLinkable(err)) continue; // never link an unsafe address
                  await client.attachUrl(card.id, f.url, f.name);
                  await say(
                    "attachment_linked",
                    `A file was too large to upload to Trello, so it was added as a link.`,
                  );
                }
              }
            };
          } else if (dest.config.kind === "slack") {
            const config = dest.config;
            const client = await slackClient(ctx, connection);
            const t = await chatTicket(ctx, p.orgId, issue, dest.id);
            const posted = await client.post(config.channelId, slackTicketMessage(t));
            const url = await client
              .permalink(posted.channel, posted.ts)
              .catch(() => `https://slack.com/app_redirect?channel=${posted.channel}`);
            created = { id: slackExternalId(posted.channel, posted.ts), key: null, url };
            afterCreate = async () => {
              const files: { name: string; bytes: Uint8Array }[] = [];
              const links: string[] = [];
              for (const f of await filesFor(issue.attachmentIds, source, thread.sourceId)) {
                try {
                  const blob = await download(f.url);
                  files.push({ name: f.name, bytes: new Uint8Array(await blob.arrayBuffer()) });
                } catch (err) {
                  if (isLinkable(err)) links.push(`[${f.name.replace(/[[\]()]/g, " ")}](${f.url})`);
                }
              }
              await client.uploadToThread(posted.channel, posted.ts, files);
              if (links.length)
                await client.post(
                  posted.channel,
                  {
                    text: "Files too large to upload",
                    blocks: [
                      {
                        type: "markdown",
                        text: `**Files too large to upload**\n\n${links.join("\n")}`,
                      },
                    ],
                  },
                  posted.ts,
                );
            };
          } else if (dest.config.kind === "discord") {
            const forum = dest.config.channelType === "forum";
            const hook = await discordHook(ctx, connection);
            const t = await chatTicket(ctx, p.orgId, issue, dest.id);
            const msg = await hook.post(
              discordTicketPayload(t, { withTitle: !forum }),
              forum ? { threadName: discordPostName(t) } : {},
            );
            created = {
              id: discordExternalId(msg),
              key: null,
              url: discordMessageUrl(
                String(connection.metadata.guildId ?? ""),
                msg.channelId,
                msg.id,
              ),
            };
            afterCreate = async () => {
              // One file per message keeps each under Discord's upload limit.
              for (const f of await filesFor(issue.attachmentIds, source, thread.sourceId)) {
                const at = forum ? { threadId: msg.channelId } : {};
                try {
                  const blob = await download(f.url);
                  await hook.post(
                    {
                      content: forum ? "" : `File from the customer for: ${t.title.slice(0, 150)}`,
                    },
                    {
                      ...at,
                      files: [{ name: f.name, bytes: new Uint8Array(await blob.arrayBuffer()) }],
                    },
                  );
                } catch (err) {
                  if (!isLinkable(err)) continue;
                  await hook.post(
                    {
                      content: `File too large to upload: [${f.name.replace(/[[\]()]/g, " ")}](${f.url})`,
                    },
                    at,
                  );
                }
              }
            };
          } else if (dest.config.kind === "github") {
            const config = dest.config;
            const client = await githubClient(ctx, connection);
            const labels = await ensureGitHubLabels(
              client,
              config,
              issue.priority as Priority,
              issue.type as TicketType,
            );
            const made = await client.createIssue(config.owner, config.repo, {
              title: issue.title.slice(0, 250),
              body: githubBody(issue, config),
              labels,
            });
            created = { id: githubExternalId(made), key: `#${made.number}`, url: made.url };
          } else if (dest.config.kind === "linear") {
            const config = dest.config;
            const client = await linearClient(ctx, connection);
            const placement = await linearCreateSetup(client, config, issue.type as TicketType);
            const made = await client.createIssue({
              teamId: config.teamId,
              title: issue.title.slice(0, 250),
              description: issue.bodyMd.slice(0, 100_000),
              priority: linearPriority(issue.priority),
              labelIds: placement.labelIds,
              ...(placement.stateId ? { stateId: placement.stateId } : {}),
              ...(placement.projectId ? { projectId: placement.projectId } : {}),
              ...(issue.dueDate ? { dueDate: issue.dueDate } : {}),
            });
            created = { id: made.id, key: made.identifier, url: made.url };
            afterCreate = async () => {
              const lines: string[] = [];
              for (const f of await filesFor(issue.attachmentIds, source, thread.sourceId)) {
                try {
                  const blob = await download(f.url);
                  const asset = await client.uploadFile(blob, f.name);
                  lines.push(linearFileMarkdown(f.name, asset, blob.type));
                } catch (err) {
                  if (!isLinkable(err)) continue; // never link an unsafe address
                  lines.push(
                    `[${f.name.replace(/[[\]()]/g, " ")}](${f.url}) (too large to upload)`,
                  );
                }
              }
              if (lines.length)
                await client.addComment(
                  made.id,
                  `**Files from the customer**\n\n${lines.join("\n\n")}`,
                );
            };
          } else {
            const config = dest.config as JiraConfig;
            const issueTypeId = config.issueTypeMap[issue.type];
            if (!issueTypeId) {
              await mark({
                status: "failed",
                lastError: "No Jira issue type is mapped for this ticket type.",
              });
              await say(
                "delivery_failed",
                `No Jira issue type is mapped for "${TICKET_TYPE_LABELS[issue.type as TicketType]}" tickets.`,
              );
              return;
            }
            const accessToken = await jiraAccessToken(ctx, connection);
            const client = new JiraClient({
              accessToken,
              cloudId: config.cloudId,
              fetch: ctx.fetch,
            });
            const made = await client.createIssue({
              projectKey: config.projectKey,
              issueTypeId,
              summary: issue.title.slice(0, 250),
              description: markdownToAdf(issue.bodyMd),
              labels: jiraLabels(config, issue.type as TicketType),
            });
            const sites =
              (connection.metadata.sites as { id: string; url: string }[] | undefined) ?? [];
            const siteUrl = sites.find((s) => s.id === config.cloudId)?.url ?? "";
            created = { id: made.id, key: made.key, url: `${siteUrl}/browse/${made.key}` };
            afterCreate = async () => {
              // Priority and due date are edits: they are not on every create screen (Phase 0).
              const priorityId = config.priorityMap[String(issue.priority)];
              if (priorityId) {
                try {
                  await client.editIssue(made.key, { fields: { priority: { id: priorityId } } });
                } catch {
                  await client
                    .editIssue(made.key, {
                      update: { labels: [{ add: `priority-${issue.priority}` }] },
                    })
                    .catch(() => {});
                  await say(
                    "priority_label",
                    "This Jira project does not allow setting priority, so it was added as a label.",
                  );
                }
              }
              if (issue.dueDate) {
                await client
                  .editIssue(made.key, { fields: { duedate: issue.dueDate } })
                  .catch(() =>
                    say(
                      "due_date_skipped",
                      "This Jira project does not have a due date field, so the date was skipped.",
                    ),
                  );
              }
              const files = await filesFor(issue.attachmentIds, source, thread.sourceId);
              for (const f of files) {
                try {
                  await client.uploadAttachment(made.key, await download(f.url), f.name);
                } catch (err) {
                  if (!isLinkable(err)) continue;
                  await client.addComment(
                    made.key,
                    markdownToAdf(`Customer file (too large to upload): [${f.name}](${f.url})`),
                  );
                  await say(
                    "attachment_linked",
                    "A file was too large to upload to Jira, so it was added as a link.",
                  );
                }
              }
            };
          }
        } catch (err) {
          const outcome = classify(err);
          if (outcome === "retry" && !opts.finalAttempt) {
            await mark({ lastError: "Temporary problem, retrying." });
            throw err;
          }
          if (outcome === "auth") {
            await updateConnection(ctx, connection, {
              status: "revoked",
              statusDetail: `${where} no longer accepts this connection. Please reconnect.`,
            });
          }
          const status = outcome === "gone" ? "broken" : "failed";
          const reason =
            outcome === "auth"
              ? `${where} no longer accepts this connection.`
              : outcome === "gone"
                ? isChatDestination(dest)
                  ? `The ${where} channel could not be found, or TriageFox is no longer in it.`
                  : `The ${where} board, list or project could not be found.`
                : outcome === "invalid"
                  ? `${where} rejected the ticket.`
                  : `${where} did not respond after several tries.`;
          await mark({ status, lastError: reason });
          await say("delivery_failed", reason);
          ctx.log.warn(
            { issueId: issue.id, destinationId: dest.id, outcome, err: (err as Error).message },
            "ticket delivery failed",
          );
          if (outcome === "retry") throw new UnrecoverableError(reason);
          return;
        }

        // Saved before any extras, so a crash or retry from here on can never create a second ticket.
        await mark({
          status: "ok",
          externalId: created.id,
          externalKey: created.key,
          url: created.url,
          lastError: null,
          lastPushedAt: new Date(),
        });
        await say(
          "ticket_created",
          isChatDestination(dest)
            ? `Posted the ticket in ${where}.`
            : created.key
              ? `Created ${where} issue ${created.key}.`
              : `Created a ${where} card.`,
          {
            url: created.url,
          },
        );
        // Slack and Discord messages already posted for this issue get a link to the new ticket.
        if (!isChatDestination(dest))
          await addLinkToChatMessages(ctx, p.orgId, issue).catch(() => undefined);
        try {
          await afterCreate?.();
        } catch (err) {
          ctx.log.warn({ issueId: issue.id, err: (err as Error).message }, "ticket extras failed");
          await say(
            "extras_failed",
            `The ${where} ticket was created, but some details (attachments, priority or due date) could not be added.`,
          );
        }
      },
      { ttlMs: 120_000, waitMs: 10_000 },
    );
  };
}
