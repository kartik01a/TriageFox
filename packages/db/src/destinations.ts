import type { connections } from "./schema/connections";
import type { DestinationConfig, LabelMap } from "./schema/tickets";

type Connection = typeof connections.$inferSelect;

/**
 * The destination settings an automation gets from a connection's chosen target
 * (`connections.metadata.defaults`), or null while no usable target has been chosen.
 */
export function destinationConfigFromDefaults(
  c: Pick<Connection, "provider" | "metadata">,
): DestinationConfig | null {
  const d = c.metadata.defaults as Record<string, unknown> | undefined;
  if (!d) return null;
  if (c.provider === "trello" && d.boardId && d.listId)
    return {
      kind: "trello",
      boardId: String(d.boardId),
      listId: String(d.listId),
      ...(d.labels ? { labelMap: d.labels as LabelMap } : {}),
    };
  if (c.provider === "jira" && d.projectKey && d.setupOk)
    return {
      kind: "jira",
      cloudId: String(d.cloudId),
      projectKey: String(d.projectKey),
      issueTypeMap: d.issueTypeMap as Record<string, string>,
      priorityMap: d.priorityMap as Record<string, string>,
      ...(d.typeLabels ? { typeLabels: d.typeLabels as Record<string, string | null> } : {}),
    };
  if (c.provider === "linear" && d.teamId)
    return {
      kind: "linear",
      teamId: String(d.teamId),
      ...(d.stateId ? { stateId: String(d.stateId) } : {}),
      ...(d.projectId ? { projectId: String(d.projectId) } : {}),
      ...(d.typeLabels ? { typeLabels: d.typeLabels as Record<string, string | null> } : {}),
    };
  // A public repository is usable only once the owner has confirmed its issues are public (ADR 0020).
  if (c.provider === "github" && d.owner && d.repo && (!d.public || d.publicConfirmed))
    return {
      kind: "github",
      owner: String(d.owner),
      repo: String(d.repo),
      public: !!d.public,
      ...(d.typeLabels ? { typeLabels: d.typeLabels as Record<string, string | null> } : {}),
    };
  if (c.provider === "slack" && d.channelId)
    return { kind: "slack", channelId: String(d.channelId), minPriority: minPriority(d) };
  // Discord's channel type is fixed when connecting (the test message proves it).
  if (c.provider === "discord" && (d.channelType === "forum" || d.channelType === "text"))
    return { kind: "discord", channelType: d.channelType, minPriority: minPriority(d) };
  return null;
}

/** The lowest priority a channel destination posts, 1 (every ticket) to 5. */
function minPriority(d: Record<string, unknown>) {
  const n = Number(d.minPriority ?? 1);
  return Number.isInteger(n) && n >= 1 && n <= 5 ? n : 1;
}
