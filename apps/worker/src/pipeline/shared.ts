import {
  type ChatConversation,
  type ChatMessage,
  GITHUB_PRIORITY_COLORS,
  type GitHubClient,
  githubFilesNote,
  type LinearClient,
  ProviderError,
  publicRepoSafe,
  type SafeDownloadOptions,
  safeDownload,
  type TrelloClient,
  UnsafeUrlError,
} from "@triagefox/connectors";
import { eq, schema, withOrg } from "@triagefox/db";
import { RpcError } from "@triagefox/rpc";
import {
  PRIORITY_NAMES,
  type Priority,
  TICKET_TYPE_LABELS,
  type TicketType,
} from "@triagefox/shared";
import type { Ctx } from "../rpc/context";
import { chatSource, type SourceDeps } from "./sources";

type Destination = typeof schema.automationDestinations.$inferSelect;
type Connection = typeof schema.connections.$inferSelect;
export type TrelloConfig = Extract<Destination["config"], { kind: "trello" }>;
export type JiraConfig = Extract<Destination["config"], { kind: "jira" }>;

const MAX_ATTACHMENTS = 10;
const MAX_FILE_BYTES = 10 * 1024 * 1024;

const PRIORITY_COLOR: Record<Priority, string> = {
  5: "red",
  4: "orange",
  3: "yellow",
  2: "lime",
  1: "green",
};
const TYPE_COLOR: Record<TicketType, string> = {
  bug: "blue",
  ui_ux: "sky",
  feature: "purple",
  improvement: "pink",
  performance: "sky",
  infra: "black",
  security: "black",
  data: "purple",
};
export const priorityLabelName = (p: Priority) => `P${p} ${PRIORITY_NAMES[p]}`;

export interface DeliverDeps extends SourceDeps {
  ctx: Ctx;
  /** Tests inject the file host / resolver here. */
  download?: Partial<SafeDownloadOptions>;
}

export type Outcome = "retry" | "auth" | "gone" | "invalid";
export function classify(err: unknown): Outcome {
  if (err instanceof ProviderError) {
    if (err.kind === "auth") return "auth";
    if (err.kind === "not_found") return "gone";
    if (err.kind === "invalid") return "invalid";
    return "retry";
  }
  if (err instanceof RpcError) {
    if (err.code === "auth_expired") return "auth";
    if (err.code === "not_found") return "gone";
    if (err.code === "invalid" || err.code === "not_configured") return "invalid";
    return "retry";
  }
  return "retry";
}

/** An oversize file is linked instead; a file from a disallowed or private address is dropped. */
export const isLinkable = (err: unknown) =>
  !(err instanceof UnsafeUrlError) || /too large/i.test(err.message);

export const dueIso = (d: string | null) => (d ? `${d}T12:00:00.000Z` : undefined);

/**
 * The labels a card gets for this priority and type. The customer's own choice (`labelMap`, ADR 0013)
 * wins: a label they picked, or none. Anything they left on default gets the default label, found or
 * created on the board, with its id remembered. A picked label that was deleted from the board since is
 * skipped rather than failing the card.
 */
export async function ensureTrelloLabels(
  ctx: Ctx,
  orgId: string,
  client: TrelloClient,
  dest: Destination,
  config: TrelloConfig,
  priority: Priority,
  type: TicketType,
): Promise<{ priority?: string; type?: string }> {
  const map = config.labelMap ?? {};
  const chosen = <K extends string>(m: Record<string, string | null> | undefined, key: K) =>
    m && Object.hasOwn(m, key)
      ? { set: true as const, id: m[key] ?? null }
      : { set: false as const };
  const pChoice = chosen(map.priorities, String(priority));
  const tChoice = chosen(map.types, type);

  const known = config.labelIds ?? {};
  const cachedP = pChoice.set ? undefined : known.priorities?.[String(priority)];
  const cachedT = tChoice.set ? undefined : known.types?.[type];
  const needBoard =
    (pChoice.set ? !!pChoice.id : !cachedP) || (tChoice.set ? !!tChoice.id : !cachedT);
  const board = needBoard ? await client.listLabels(config.boardId) : [];
  const exists = (id: string | null) => (id && board.some((l) => l.id === id) ? id : undefined);
  const find = (name: string) => board.find((l) => l.name.toLowerCase() === name.toLowerCase())?.id;

  const defaultP = async () =>
    find(priorityLabelName(priority)) ??
    (
      await client.createLabel(
        config.boardId,
        priorityLabelName(priority),
        PRIORITY_COLOR[priority],
      )
    ).id;
  const defaultT = async () =>
    find(TICKET_TYPE_LABELS[type]) ??
    (await client.createLabel(config.boardId, TICKET_TYPE_LABELS[type], TYPE_COLOR[type])).id;
  const priorityId = pChoice.set ? exists(pChoice.id) : (cachedP ?? (await defaultP()));
  const typeId = tChoice.set ? exists(tChoice.id) : (cachedT ?? (await defaultT()));

  // A default label that was just found or created is remembered, so the next card needs no lookup.
  const remember = (!pChoice.set && priorityId !== cachedP) || (!tChoice.set && typeId !== cachedT);
  if (remember) {
    const next: TrelloConfig = {
      ...config,
      labelIds: {
        priorities: {
          ...known.priorities,
          ...(!pChoice.set && priorityId ? { [String(priority)]: priorityId } : {}),
        },
        types: { ...known.types, ...(!tChoice.set && typeId ? { [type]: typeId } : {}) },
      },
    };
    await withOrg(ctx.db, orgId, (tx) =>
      tx
        .update(schema.automationDestinations)
        .set({ config: next })
        .where(eq(schema.automationDestinations.id, dest.id)),
    );
  }
  return { priority: priorityId, type: typeId };
}

/** Jira labels for a new issue: "from-chat", the type's label (the customer's choice, ADR 0013), extras. */
export type LinearConfig = Extract<Destination["config"], { kind: "linear" }>;

/**
 * The label name for a Linear issue (ADR 0013): the customer's choice, else the type's display name
 * ("Bug", "Feature", "Improvement" match Linear's default workspace labels).
 */
export function linearLabelNames(config: LinearConfig, type: TicketType) {
  const chosen = config.typeLabels && Object.hasOwn(config.typeLabels, type);
  const typeLabel = chosen ? config.typeLabels?.[type] : TICKET_TYPE_LABELS[type];
  return typeLabel ? [typeLabel] : [];
}

/**
 * Where a new Linear issue starts and which labels it gets: the chosen state, else the team's Triage
 * inbox when triage is on, else Linear's default (ADR 0016). Only existing labels are used: creating one
 * needs Linear's broad `write` scope, which TriageFox does not ask for, so a missing label is skipped.
 */
export async function linearCreateSetup(
  client: LinearClient,
  config: LinearConfig,
  type: TicketType,
) {
  const setup = await client.teamSetup(config.teamId);
  const stateId =
    (config.stateId && setup.states.some((s) => s.id === config.stateId)
      ? config.stateId
      : undefined) ??
    (setup.triageEnabled ? setup.states.find((s) => s.type === "triage")?.id : undefined);
  const labelIds: string[] = [];
  for (const name of linearLabelNames(config, type)) {
    const found = setup.labels.find((l) => l.name.toLowerCase() === name.toLowerCase());
    if (found) labelIds.push(found.id);
  }
  const projectId =
    config.projectId && setup.projects.some((p) => p.id === config.projectId)
      ? config.projectId
      : undefined;
  return { stateId, labelIds, projectId };
}

export function jiraLabels(config: JiraConfig, type: TicketType) {
  const chosen = config.typeLabels && Object.hasOwn(config.typeLabels, type);
  const typeLabel = chosen ? config.typeLabels?.[type] : type;
  return [
    ...new Set(["from-chat", ...(typeLabel ? [typeLabel] : []), ...(config.extraLabels ?? [])]),
  ];
}

/** Every label id that stands for a priority on this board (default or chosen), to swap on a change. */
export function trelloPriorityLabelIds(config: TrelloConfig) {
  return new Set(
    [
      ...Object.values(config.labelIds?.priorities ?? {}),
      ...Object.values(config.labelMap?.priorities ?? {}),
    ].filter((id): id is string => !!id),
  );
}

export interface FileDeps extends SourceDeps {
  /** Tests inject the file host / resolver here. */
  download?: Partial<SafeDownloadOptions>;
}

/**
 * Customer files for a ticket: looked up in the live conversation (never stored) and downloaded safely,
 * only from the hosts that conversation's source serves files from.
 */
export function fileTools(deps: FileDeps) {
  const hostsByUrl = new Map<string, Pick<ChatConversation, "fileHosts" | "followFileRedirects">>();
  return {
    async filesFor(ids: string[], sourceConnection: Connection, sourceId: string) {
      if (ids.length === 0) return [];
      const source = chatSource(deps, sourceConnection);
      if (!source) return [];
      const conversation = await source.fetchConversation(sourceId);
      const wanted = new Set(ids);
      const files = conversation.messages
        .filter(
          (m): m is ChatMessage & { file: NonNullable<ChatMessage["file"]> } =>
            !!m.file && wanted.has(m.fingerprint),
        )
        .slice(0, MAX_ATTACHMENTS)
        .map((m) => m.file);
      for (const f of files) hostsByUrl.set(f.url, conversation);
      return files;
    },
    async download(url: string) {
      const d = await safeDownload(url, {
        allowedHosts: hostsByUrl.get(url)?.fileHosts ?? [],
        followPublicRedirects: hostsByUrl.get(url)?.followFileRedirects,
        maxBytes: MAX_FILE_BYTES,
        ...deps.download,
      });
      return new Response(d.stream, { headers: { "content-type": d.contentType } }).blob();
    },
  };
}

// ---- GitHub (ADR 0020) ----------------------------------------------------------------------
export type GitHubConfig = Extract<Destination["config"], { kind: "github" }>;

/** GitHub's own default names where they exist (`bug`, `enhancement`); otherwise our type names. */
const GITHUB_TYPE_LABEL: Record<TicketType, string> = {
  bug: "bug",
  ui_ux: "UI/UX",
  feature: "enhancement",
  improvement: "enhancement",
  performance: "performance",
  infra: "infra",
  security: "security",
  data: "data",
};
const GITHUB_TYPE_COLOR: Record<TicketType, string> = {
  bug: "d73a4a",
  ui_ux: "c5def5",
  feature: "a2eeef",
  improvement: "a2eeef",
  performance: "bfd4f2",
  infra: "5319e7",
  security: "b60205",
  data: "d4c5f9",
};

/** The type label: the customer's choice (ADR 0013), or the default name. Null means none. */
export function githubTypeLabel(config: GitHubConfig, type: TicketType): string | null {
  if (config.typeLabels && Object.hasOwn(config.typeLabels, type))
    return config.typeLabels[type] ?? null;
  return GITHUB_TYPE_LABEL[type];
}

const isPriorityLabel = (name: string) => /^P[1-5] [A-Za-z]+$/.test(name);

/** Makes sure the issue's labels exist in the repo (with our colours when we create them). */
export async function ensureGitHubLabels(
  client: GitHubClient,
  config: GitHubConfig,
  priority: Priority,
  type: TicketType,
): Promise<string[]> {
  const typeLabel = githubTypeLabel(config, type);
  const wanted = [
    ...(typeLabel ? [{ name: typeLabel, color: GITHUB_TYPE_COLOR[type] }] : []),
    { name: priorityLabelName(priority), color: GITHUB_PRIORITY_COLORS[priority] ?? "ededed" },
  ];
  const existing = await client.listLabels(config.owner, config.repo);
  for (const w of wanted)
    if (!existing.some((l) => l.name.toLowerCase() === w.name.toLowerCase()))
      await client.createLabel(config.owner, config.repo, w);
  return wanted.map((w) => w.name);
}

/** The issue's labels with the priority label swapped for a new one. */
export function swapGitHubPriority(labels: string[], priority: Priority) {
  return [...labels.filter((l) => !isPriorityLabel(l)), priorityLabelName(priority)];
}

/**
 * The issue description: the ticket body, the requested due date (GitHub has no field for it), and a
 * note about the customer's files (GitHub has no API to attach them). In a public repo, names and the
 * conversation link are removed (ADR 0020).
 */
export function githubBody(
  issue: { bodyMd: string; dueDate: string | null; attachmentIds: string[] },
  config: GitHubConfig,
) {
  const source = /^Source: (\S+)$/m.exec(issue.bodyMd)?.[1];
  const extra = [
    issue.dueDate ? `**Due date the customer asked for:** ${issue.dueDate}` : "",
    githubFilesNote(issue.attachmentIds.length, config.public ? undefined : source),
  ].filter(Boolean);
  const body = extra.length ? `${issue.bodyMd}\n\n${extra.join("\n\n")}` : issue.bodyMd;
  return (config.public ? publicRepoSafe(body) : body).slice(0, 60_000);
}
