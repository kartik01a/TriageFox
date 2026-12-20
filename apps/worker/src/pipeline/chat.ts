import {
  type ChatTicket,
  discordTicketPayload,
  parseDiscordExternalId,
  parseSlackExternalId,
  slackTicketMessage,
} from "@triagefox/connectors";
import { and, eq, ne, schema, withOrg } from "@triagefox/db";
import { PROVIDER_NAMES, type Priority, type TicketType } from "@triagefox/shared";
import type { Ctx } from "../rpc/context";
import { discordHook, slackClient } from "../rpc/handlers";

/**
 * Slack and Discord as destinations (ADR 0020): a ticket is a channel message, follow-ups go in its
 * thread, and the message itself is re-drawn when the ticket changes (priority, "Reported by N", links
 * to the same ticket in the other tools).
 */

type Issue = typeof schema.issues.$inferSelect;
type Destination = typeof schema.automationDestinations.$inferSelect;
type Connection = typeof schema.connections.$inferSelect;

export const isChatDestination = (d: Pick<Destination, "config">) =>
  d.config.kind === "slack" || d.config.kind === "discord";

/** The ticket as a channel message, with links to where the same ticket lives in the other tools. */
export async function chatTicket(
  ctx: Ctx,
  orgId: string,
  issue: Issue,
  destinationId: string,
): Promise<ChatTicket> {
  const rows = await withOrg(ctx.db, orgId, (tx) =>
    tx
      .select({
        url: schema.destinationTickets.url,
        key: schema.destinationTickets.externalKey,
        provider: schema.connections.provider,
      })
      .from(schema.destinationTickets)
      .innerJoin(
        schema.automationDestinations,
        eq(schema.automationDestinations.id, schema.destinationTickets.destinationId),
      )
      .innerJoin(
        schema.connections,
        eq(schema.connections.id, schema.automationDestinations.connectionId),
      )
      .where(
        and(
          eq(schema.destinationTickets.issueId, issue.id),
          eq(schema.destinationTickets.status, "ok"),
          ne(schema.destinationTickets.destinationId, destinationId),
        ),
      ),
  );
  return {
    title: issue.title,
    bodyMd: issue.bodyMd,
    type: issue.type as TicketType,
    priority: issue.priority as Priority,
    dueDate: issue.dueDate,
    links: rows
      .filter((r) => r.url && r.provider !== "slack" && r.provider !== "discord")
      .map((r) => ({
        name: `${PROVIDER_NAMES[r.provider]}${r.key ? ` ${r.key}` : ""}`,
        url: r.url as string,
      })),
  };
}

/** Re-draws a ticket's channel message from the issue as it is now. */
export async function redrawChatTicket(
  ctx: Ctx,
  orgId: string,
  issue: Issue,
  dest: Destination,
  connection: Connection,
  externalId: string,
) {
  const t = await chatTicket(ctx, orgId, issue, dest.id);
  if (dest.config.kind === "slack") {
    const at = parseSlackExternalId(externalId);
    await (await slackClient(ctx, connection)).update(at.channel, at.ts, slackTicketMessage(t));
  } else if (dest.config.kind === "discord") {
    const forum = dest.config.channelType === "forum";
    const at = parseDiscordExternalId(externalId);
    await (await discordHook(ctx, connection)).edit(
      at.messageId,
      discordTicketPayload(t, { withTitle: !forum }),
      forum ? at.channelId : undefined,
    );
  }
}

/**
 * After a ticket reaches a tracker (Jira, Trello…), adds its link to the Slack and Discord messages
 * already posted for the same issue. Best effort: a failure here never fails the delivery.
 */
export async function addLinkToChatMessages(ctx: Ctx, orgId: string, issue: Issue) {
  const rows = await withOrg(ctx.db, orgId, (tx) =>
    tx
      .select({
        ticket: schema.destinationTickets,
        dest: schema.automationDestinations,
        connection: schema.connections,
      })
      .from(schema.destinationTickets)
      .innerJoin(
        schema.automationDestinations,
        eq(schema.automationDestinations.id, schema.destinationTickets.destinationId),
      )
      .innerJoin(
        schema.connections,
        eq(schema.connections.id, schema.automationDestinations.connectionId),
      )
      .where(
        and(
          eq(schema.destinationTickets.issueId, issue.id),
          eq(schema.destinationTickets.status, "ok"),
        ),
      ),
  );
  for (const r of rows) {
    if (!isChatDestination(r.dest) || !r.ticket.externalId || r.connection.status !== "active")
      continue;
    try {
      await redrawChatTicket(ctx, orgId, issue, r.dest, r.connection, r.ticket.externalId);
    } catch (err) {
      ctx.log.warn(
        { issueId: issue.id, destinationId: r.dest.id, err: (err as Error).message },
        "could not add the ticket link to the channel message",
      );
    }
  }
}
