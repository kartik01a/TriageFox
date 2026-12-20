import { suggestIssueTypeMap, suggestPriorityMap, usableIssueTypes } from "@triagefox/connectors";
import { and, eq, schema, withOrg } from "@triagefox/db";
import { PRIORITIES, TICKET_TYPES } from "@triagefox/shared";
import { z } from "zod";
import { getAutomation, syncDestinations } from "@/lib/automations";
import { audit, getConnectionView } from "@/lib/connections";
import { db } from "@/lib/db";
import { json, managerGuard, rpcErrorResponse } from "@/lib/guards";
import { rpc } from "@/lib/rpc";

type Params = { params: Promise<{ id: string }> };

async function connectionFor(req: Request, params: Params["params"]) {
  const guard = await managerGuard(req, { checkOrigin: req.method !== "GET" });
  if (!guard.ok) return { response: guard.response } as const;
  const id = z.uuid().safeParse((await params).id);
  if (!id.success) return { response: json({ ok: false, error: "Not found." }, 404) } as const;
  const orgId = guard.ctx.workspace.id;
  const conn = await getConnectionView(orgId, id.data);
  if (!conn) return { response: json({ ok: false, error: "Not found." }, 404) } as const;
  return { orgId, conn, userId: guard.ctx.session.user.id } as const;
}

/** Lists what the customer can pick: Trello boards/lists, Jira projects and project setup. */
export async function GET(req: Request, { params }: Params) {
  const c = await connectionFor(req, params);
  if ("response" in c) return c.response;
  const q = new URL(req.url).searchParams;
  const base = { orgId: c.orgId, connectionId: c.conn.id };
  try {
    switch (`${c.conn.provider}:${q.get("kind")}`) {
      case "trello:boards":
        return json({ ok: true, ...(await rpc().call("trello.listBoards", base)) });
      case "trello:lists":
        return json({
          ok: true,
          ...(await rpc().call("trello.listLists", { ...base, boardId: q.get("boardId") ?? "" })),
        });
      case "jira:projects":
        return json({
          ok: true,
          ...(await rpc().call("jira.listProjects", { ...base, cloudId: q.get("cloudId") ?? "" })),
        });
      case "jira:setup": {
        const setup = await rpc().call(
          "jira.projectSetup",
          { ...base, cloudId: q.get("cloudId") ?? "", projectKey: q.get("projectKey") ?? "" },
          { timeoutMs: 40_000 },
        );
        return json({
          ok: true,
          ...setup,
          suggestions: {
            issueTypeMap: suggestIssueTypeMap(setup.issueTypes),
            priorityMap: suggestPriorityMap(setup.priorities),
          },
        });
      }
      case "slack:channels":
        return json({ ok: true, ...(await rpc().call("slack.listChannels", base)) });
      case "github:repos":
        return json({ ok: true, ...(await rpc().call("github.listRepos", base)) });
      case "linear:teams":
        return json({ ok: true, ...(await rpc().call("linear.listTeams", base)) });
      case "linear:setup":
        return json({
          ok: true,
          ...(await rpc().call("linear.teamSetup", { ...base, teamId: q.get("teamId") ?? "" })),
        });
      default:
        return json({ ok: false, error: "Unknown request." }, 400);
    }
  } catch (err) {
    return rpcErrorResponse(err);
  }
}

const trelloBody = z.object({ boardId: z.string().min(1), listId: z.string().min(1) });
const jiraBody = z.object({
  cloudId: z.string().min(1),
  projectKey: z.string().min(1),
  issueTypeMap: z.record(z.enum(TICKET_TYPES), z.string().min(1)),
  priorityMap: z.record(z.enum(PRIORITIES.map(String) as [string, ...string[]]), z.string().min(1)),
});

const linearBody = z.object({
  teamId: z.string().min(1).max(100),
  stateId: z.string().min(1).max(100).nullish(),
  projectId: z.string().min(1).max(100).nullish(),
});

const githubBody = z.object({
  fullName: z.string().regex(/^[\w.-]{1,100}\/[\w.-]{1,100}$/),
  /** Required for a public repository: its issues can be read by anyone (ADR 0020). */
  publicConfirmed: z.boolean().default(false),
});

/** Slack and Discord: the lowest priority the channel hears about (ADR 0020). 1 = every ticket. */
const minPriority = z.coerce.number().int().min(1).max(5).default(1);
const slackBody = z.object({ channelId: z.string().regex(/^[CG][A-Z0-9]{2,30}$/), minPriority });
const discordBody = z.object({ minPriority });

/** Saves the chosen target as this connection's defaults, after re-checking it with the provider. */
export async function PUT(req: Request, { params }: Params) {
  const c = await connectionFor(req, params);
  if ("response" in c) return c.response;
  const base = { orgId: c.orgId, connectionId: c.conn.id };
  const raw = await req.json().catch(() => null);
  let defaults: Record<string, unknown>;

  try {
    if (c.conn.provider === "trello") {
      const body = trelloBody.safeParse(raw);
      if (!body.success) return json({ ok: false, error: "Choose a board and a list." }, 400);
      // Never trust names or ids from the browser: confirm with Trello.
      const [{ boards }, { lists }] = await Promise.all([
        rpc().call("trello.listBoards", base),
        rpc().call("trello.listLists", { ...base, boardId: body.data.boardId }),
      ]);
      const board = boards.find((b) => b.id === body.data.boardId);
      const list = lists.find((l) => l.id === body.data.listId);
      if (!board || !list)
        return json({ ok: false, error: "That board or list isn't available any more." }, 400);
      defaults = { boardId: board.id, boardName: board.name, listId: list.id, listName: list.name };
    } else if (c.conn.provider === "jira") {
      const body = jiraBody.safeParse(raw);
      if (!body.success)
        return json({ ok: false, error: "Choose a project and complete the mappings." }, 400);
      const setup = await rpc().call(
        "jira.projectSetup",
        { ...base, cloudId: body.data.cloudId, projectKey: body.data.projectKey },
        { timeoutMs: 40_000 },
      );
      const usable = new Map(usableIssueTypes(setup.issueTypes).map((t) => [t.id, t]));
      const priorityIds = new Set(setup.priorities.map((p) => p.id));
      const typeIds = Object.values(body.data.issueTypeMap);
      const missing = TICKET_TYPES.filter((t) => !body.data.issueTypeMap[t]);
      if (missing.length)
        return json({ ok: false, error: "Choose an issue type for every ticket category." }, 400);
      const blocked = typeIds
        .map((id) => setup.issueTypes.find((t) => t.id === id))
        .find((t) => t && t.blockingFields.length > 0);
      if (blocked)
        return json(
          {
            ok: false,
            error: `“${blocked.name}” has required fields TriageFox can't fill (${blocked.blockingFields.map((f) => f.name).join(", ")}). Pick another type or make those fields optional in Jira.`,
          },
          400,
        );
      if (typeIds.some((id) => !usable.has(id)))
        return json({ ok: false, error: "One of the chosen issue types isn't available." }, 400);
      if (Object.values(body.data.priorityMap).some((id) => !priorityIds.has(id)))
        return json({ ok: false, error: "One of the chosen priorities isn't available." }, 400);
      const project = (
        await rpc().call("jira.listProjects", { ...base, cloudId: body.data.cloudId })
      ).projects.find((p) => p.key === body.data.projectKey);
      if (!project) return json({ ok: false, error: "That project isn't available." }, 400);
      defaults = {
        cloudId: body.data.cloudId,
        projectKey: project.key,
        projectName: project.name,
        issueTypeMap: body.data.issueTypeMap,
        priorityMap: body.data.priorityMap,
        // Priority and due date aren't always on the create screen; the worker adapts (set after creating).
        setupOk: true,
      };
    } else if (c.conn.provider === "linear") {
      const body = linearBody.safeParse(raw);
      if (!body.success) return json({ ok: false, error: "Choose a team." }, 400);
      // Never trust names or ids from the browser: confirm with Linear.
      const [{ teams }, setup] = await Promise.all([
        rpc().call("linear.listTeams", base),
        rpc().call("linear.teamSetup", { ...base, teamId: body.data.teamId }),
      ]);
      const team = teams.find((t) => t.id === body.data.teamId);
      const state = body.data.stateId
        ? setup.states.find((s) => s.id === body.data.stateId)
        : undefined;
      const project = body.data.projectId
        ? setup.projects.find((p) => p.id === body.data.projectId)
        : undefined;
      if (!team || (body.data.stateId && !state) || (body.data.projectId && !project))
        return json(
          { ok: false, error: "That team, state or project isn't available any more." },
          400,
        );
      defaults = {
        teamId: team.id,
        teamName: team.name,
        teamKey: team.key,
        ...(state ? { stateId: state.id, stateName: state.name } : {}),
        ...(project ? { projectId: project.id, projectName: project.name } : {}),
      };
    } else if (c.conn.provider === "github") {
      const body = githubBody.safeParse(raw);
      if (!body.success) return json({ ok: false, error: "Choose a repository." }, 400);
      // Never trust the browser: the repo must be one this installation can use, and its visibility
      // comes from GitHub.
      const { repos } = await rpc().call("github.listRepos", base);
      const repo = repos.find((r) => r.fullName.toLowerCase() === body.data.fullName.toLowerCase());
      if (!repo)
        return json(
          {
            ok: false,
            error: "TriageFox can't reach that repository. Add it to the app in GitHub.",
          },
          400,
        );
      if (repo.archived || !repo.hasIssues)
        return json(
          { ok: false, error: "That repository is archived or has issues turned off." },
          400,
        );
      if (!repo.private && !body.data.publicConfirmed)
        return json(
          {
            ok: false,
            error: "This repository is public. Confirm that anyone may read its issues.",
            needsPublicConfirm: true,
          },
          400,
        );
      defaults = {
        owner: repo.owner,
        repo: repo.name,
        fullName: repo.fullName,
        public: !repo.private,
        ...(repo.private ? {} : { publicConfirmed: true }),
      };
    } else if (c.conn.provider === "slack") {
      const body = slackBody.safeParse(raw);
      if (!body.success) return json({ ok: false, error: "Choose a channel." }, 400);
      // The worker checks the bot can see the channel and joins it when public.
      const ch = await rpc().call("slack.useChannel", { ...base, channelId: body.data.channelId });
      defaults = {
        channelId: ch.id,
        channelName: ch.name,
        isPrivate: ch.isPrivate,
        minPriority: body.data.minPriority,
      };
    } else if (c.conn.provider === "discord") {
      const body = discordBody.safeParse(raw);
      if (!body.success) return json({ ok: false, error: "Choose a priority." }, 400);
      // The channel type was proven by the test message when connecting; it cannot change here.
      const channelType = c.conn.metadata.channelType === "text" ? "text" : "forum";
      defaults = { channelType, minPriority: body.data.minPriority };
    } else {
      return json({ ok: false, error: "This connection has no target to choose." }, 400);
    }
  } catch (err) {
    return rpcErrorResponse(err);
  }

  await withOrg(db(), c.orgId, async (tx) => {
    const [row] = await tx
      .select({ metadata: schema.connections.metadata })
      .from(schema.connections)
      .where(and(eq(schema.connections.id, c.conn.id), eq(schema.connections.orgId, c.orgId)));
    // Keep the label choice (ADR 0013): Jira labels are site-wide; Trello label ids belong to one board.
    const prev = (row?.metadata?.defaults ?? {}) as Record<string, unknown>;
    if (
      (c.conn.provider === "jira" ||
        c.conn.provider === "linear" ||
        c.conn.provider === "github") &&
      prev.typeLabels
    )
      defaults.typeLabels = prev.typeLabels;
    if (c.conn.provider === "trello" && prev.labels && prev.boardId === defaults.boardId)
      defaults.labels = prev.labels;
    await tx
      .update(schema.connections)
      .set({ metadata: { ...(row?.metadata ?? {}), defaults } })
      .where(and(eq(schema.connections.id, c.conn.id), eq(schema.connections.orgId, c.orgId)));
  });
  // Keep the automation's destinations in step with the chosen target.
  const automation = await getAutomation(c.orgId);
  if (automation) await syncDestinations(c.orgId, automation.id);
  await audit({
    orgId: c.orgId,
    actorUserId: c.userId,
    action: "connection.targets_updated",
    target: c.conn.id,
    metadata: { provider: c.conn.provider },
  });
  return json({ ok: true, defaults });
}
