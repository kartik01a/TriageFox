import { AiError } from "@triagefox/ai";
import {
  CrispPluginClient,
  exchangeJiraCode,
  exchangeLinearCode,
  GitHubClient,
  githubInstallationToken,
  githubUserInstallations,
  JiraClient,
  LinearClient,
  listJiraSites,
  ProviderError,
  refreshJiraTokens,
  refreshLinearTokens,
  revokeLinearToken,
  TrelloClient,
} from "@triagefox/connectors";
import { openSecret } from "@triagefox/crypto";
import { and, eq, schema, withOrg } from "@triagefox/db";
import { RpcError } from "@triagefox/rpc";
import type { RpcHandlers } from "@triagefox/rpc/server";
import { PROVIDER_NAMES } from "@triagefox/shared";
import { chatwootClient } from "../chatwoot";
import { linkChatwoot } from "./chatwoot";
import {
  type Ctx,
  deleteConnection,
  failWith,
  loadConnection,
  openCredentials,
  sealCredentials,
  updateConnection,
  withLock,
} from "./context";
import { linkCrispWithCode } from "./crisp-link";
import { dryRun } from "./dry-run";

type Connection = Awaited<ReturnType<typeof loadConnection>>;
const PROVIDER_LABEL = PROVIDER_NAMES;
const REFRESH_MARGIN_MS = 2 * 60 * 1000;

export function trello(ctx: Ctx, token: string) {
  const apiKey = ctx.config.TRELLO_API_KEY;
  if (!apiKey) throw new RpcError("not_configured", "Trello is not configured on this server.");
  return new TrelloClient({ apiKey, token, fetch: ctx.fetch });
}

function jiraApp(ctx: Ctx) {
  const { ATLASSIAN_CLIENT_ID: clientId, ATLASSIAN_CLIENT_SECRET: clientSecret } = ctx.config;
  if (!clientId || !clientSecret)
    throw new RpcError("not_configured", "Jira is not configured on this server.");
  return {
    clientId,
    clientSecret,
    redirectUri: `${ctx.config.APP_URL}/api/connections/jira/callback`,
  };
}

function crispPlugin(ctx: Ctx) {
  const {
    CRISP_PLUGIN_ID: identifier,
    CRISP_PLUGIN_KEY: key,
    CRISP_PLUGIN_UUID: pluginId,
  } = ctx.config;
  if (!identifier || !key || !pluginId)
    throw new RpcError("not_configured", "Crisp is not configured on this server.");
  return new CrispPluginClient({ identifier, key, pluginId, fetch: ctx.fetch });
}

type RotatingTokens = {
  accessToken: string;
  refreshToken: string;
  expiresAt: number;
  refreshedAt?: number;
};

/**
 * Returns a valid access token for an OAuth connection whose refresh tokens rotate (Jira, Linear),
 * refreshing it when it is about to expire or (with `maxAgeMs`, used by the keep-alive job) when the last
 * refresh is older than that. Concurrent refreshes would invalidate each other: one at a time per
 * connection, re-reading the stored tokens after taking the lock.
 */
async function rotatingAccessToken(
  ctx: Ctx,
  c: Connection,
  provider: "jira" | "linear",
  name: string,
  refresh: (refreshToken: string) => Promise<RotatingTokens>,
  opts: { maxAgeMs?: number },
): Promise<string> {
  const usable = (t: RotatingTokens) =>
    t.expiresAt - Date.now() > REFRESH_MARGIN_MS &&
    (opts.maxAgeMs === undefined || (t.refreshedAt ?? 0) > Date.now() - opts.maxAgeMs);
  const current = await openCredentials<RotatingTokens>(ctx, c);
  if (usable(current)) return current.accessToken;

  return withLock(ctx.redis, `conn:${c.id}`, async () => {
    const fresh = await loadConnection(ctx, c.orgId, c.id, provider);
    const tokens = await openCredentials<RotatingTokens>(ctx, fresh);
    if (usable(tokens)) return tokens.accessToken; // someone else refreshed
    try {
      const next = await refresh(tokens.refreshToken);
      await updateConnection(ctx, fresh, {
        credentialsSealed: await sealCredentials(ctx, fresh, next),
        lastVerifiedAt: new Date(),
        status: "active",
        statusDetail: null,
      });
      return next.accessToken;
    } catch (err) {
      return failWith(ctx, fresh, name, err);
    }
  });
}

export function jiraAccessToken(ctx: Ctx, c: Connection, opts: { maxAgeMs?: number } = {}) {
  return rotatingAccessToken(
    ctx,
    c,
    "jira",
    "Jira",
    (refreshToken) => refreshJiraTokens({ ...jiraApp(ctx), refreshToken, fetch: ctx.fetch }),
    opts,
  );
}

function linearApp(ctx: Ctx) {
  const { LINEAR_CLIENT_ID: clientId, LINEAR_CLIENT_SECRET: clientSecret } = ctx.config;
  if (!clientId || !clientSecret)
    throw new RpcError("not_configured", "Linear is not configured on this server.");
  return {
    clientId,
    clientSecret,
    redirectUri: `${ctx.config.APP_URL}/api/connections/linear/callback`,
  };
}

export function linearAccessToken(ctx: Ctx, c: Connection, opts: { maxAgeMs?: number } = {}) {
  return rotatingAccessToken(
    ctx,
    c,
    "linear",
    "Linear",
    (refreshToken) => refreshLinearTokens({ ...linearApp(ctx), refreshToken, fetch: ctx.fetch }),
    opts,
  );
}

/** The GitHub App's settings (ADR 0020); the private key and client secret exist only in the worker. */
export function githubApp(ctx: Ctx) {
  const {
    GITHUB_APP_ID: appId,
    GITHUB_APP_SLUG: slug,
    GITHUB_APP_CLIENT_ID: clientId,
    GITHUB_APP_CLIENT_SECRET: clientSecret,
    GITHUB_APP_PRIVATE_KEY: privateKey,
  } = ctx.config;
  if (!appId || !slug || !clientId || !clientSecret || !privateKey)
    throw new RpcError("not_configured", "GitHub is not configured on this server.");
  return { appId, slug, clientId, clientSecret, privateKey };
}

/** A client acting as the customer's installation of the GitHub App. */
export async function githubClient(ctx: Ctx, c: Connection) {
  const installationId = c.metadata.installationId;
  if (!installationId) throw new RpcError("invalid", "This GitHub connection is not set up.");
  const token = await githubInstallationToken(githubApp(ctx), String(installationId), ctx.fetch);
  return new GitHubClient({ token, fetch: ctx.fetch });
}

export async function linearClient(ctx: Ctx, c: Connection) {
  return new LinearClient({ accessToken: await linearAccessToken(ctx, c), fetch: ctx.fetch });
}

function checkJiraSite(c: Connection, cloudId: string) {
  const sites = (c.metadata.sites as { id: string }[] | undefined) ?? [];
  if (!sites.some((s) => s.id === cloudId))
    throw new RpcError("forbidden", "That Jira site is not part of this connection.");
}

export function createHandlers(ctx: Ctx): RpcHandlers {
  return {
    // ---- Trello --------------------------------------------------------------------------
    async "trello.verify"({ orgId, connectionId }) {
      const c = await loadConnection(ctx, orgId, connectionId, "trello");
      try {
        const { token } = await openCredentials<{ token: string }>(ctx, c);
        const me = await trello(ctx, token).me();
        await updateConnection(ctx, c, {
          status: "active",
          statusDetail: null,
          lastVerifiedAt: new Date(),
          metadata: {
            ...c.metadata,
            memberId: me.id,
            username: me.username,
            fullName: me.fullName,
          },
        });
        return { username: me.username, fullName: me.fullName };
      } catch (err) {
        // A token that fails on first use must not linger as a half-created connection.
        if (c.status === "pending") await deleteConnection(ctx, c);
        return failWith(ctx, c, "Trello", err);
      }
    },

    async "trello.listBoards"({ orgId, connectionId }) {
      const c = await loadConnection(ctx, orgId, connectionId, "trello");
      try {
        const { token } = await openCredentials<{ token: string }>(ctx, c);
        const boards = await trello(ctx, token).listBoards();
        return { boards: boards.map((b) => ({ id: b.id, name: b.name })) };
      } catch (err) {
        return failWith(ctx, c, "Trello", err);
      }
    },

    async "trello.listLists"({ orgId, connectionId, boardId }) {
      const c = await loadConnection(ctx, orgId, connectionId, "trello");
      try {
        const { token } = await openCredentials<{ token: string }>(ctx, c);
        return { lists: await trello(ctx, token).listLists(boardId) };
      } catch (err) {
        return failWith(ctx, c, "Trello", err);
      }
    },

    async "trello.listLabels"({ orgId, connectionId, boardId }) {
      const c = await loadConnection(ctx, orgId, connectionId, "trello");
      try {
        const { token } = await openCredentials<{ token: string }>(ctx, c);
        const labels = await trello(ctx, token).listLabels(boardId);
        return { labels: labels.map((l) => ({ id: l.id, name: l.name, color: l.color })) };
      } catch (err) {
        return failWith(ctx, c, "Trello", err);
      }
    },

    async "trello.createLabel"({ orgId, connectionId, boardId, name, color }) {
      const c = await loadConnection(ctx, orgId, connectionId, "trello");
      try {
        const { token } = await openCredentials<{ token: string }>(ctx, c);
        const l = await trello(ctx, token).createLabel(boardId, name, color);
        return { id: l.id, name: l.name ?? name, color: l.color ?? null };
      } catch (err) {
        return failWith(ctx, c, "Trello", err);
      }
    },

    // ---- Jira ----------------------------------------------------------------------------
    async "jira.complete"({ orgId, connectionId }) {
      const c = await loadConnection(ctx, orgId, connectionId, "jira");
      if (c.status !== "pending")
        throw new RpcError("invalid", "This connection is already set up.");
      try {
        const { code } = await openCredentials<{ code: string }>(ctx, c);
        const tokens = await exchangeJiraCode({ ...jiraApp(ctx), code, fetch: ctx.fetch });
        const sites = await listJiraSites(tokens.accessToken, ctx.fetch);
        if (sites.length === 0)
          throw new RpcError(
            "invalid",
            "No Jira site was shared with TriageFox. Try again and pick a site.",
          );
        await updateConnection(ctx, c, {
          credentialsSealed: await sealCredentials(ctx, c, tokens),
          status: "active",
          statusDetail: null,
          lastVerifiedAt: new Date(),
          metadata: {
            ...c.metadata,
            sites,
            cloudId: sites[0]?.id,
            siteName: sites[0]?.name,
            siteUrl: sites[0]?.url,
          },
        });
        return { sites };
      } catch (err) {
        await deleteConnection(ctx, c); // the one-time code is spent either way
        return failWith(ctx, c, "Jira", err);
      }
    },

    async "jira.listProjects"({ orgId, connectionId, cloudId }) {
      const c = await loadConnection(ctx, orgId, connectionId, "jira");
      checkJiraSite(c, cloudId);
      try {
        const accessToken = await jiraAccessToken(ctx, c);
        return {
          projects: await new JiraClient({ accessToken, cloudId, fetch: ctx.fetch }).listProjects(),
        };
      } catch (err) {
        return failWith(ctx, c, "Jira", err);
      }
    },

    async "jira.listLabels"({ orgId, connectionId, cloudId }) {
      const c = await loadConnection(ctx, orgId, connectionId, "jira");
      checkJiraSite(c, cloudId);
      try {
        const accessToken = await jiraAccessToken(ctx, c);
        return {
          labels: await new JiraClient({ accessToken, cloudId, fetch: ctx.fetch }).listLabels(),
        };
      } catch (err) {
        return failWith(ctx, c, "Jira", err);
      }
    },

    async "jira.projectSetup"({ orgId, connectionId, cloudId, projectKey }) {
      const c = await loadConnection(ctx, orgId, connectionId, "jira");
      checkJiraSite(c, cloudId);
      try {
        const accessToken = await jiraAccessToken(ctx, c);
        return await new JiraClient({ accessToken, cloudId, fetch: ctx.fetch }).projectSetup(
          projectKey,
        );
      } catch (err) {
        return failWith(ctx, c, "Jira", err);
      }
    },

    // ---- Linear --------------------------------------------------------------------------
    async "linear.complete"({ orgId, connectionId }) {
      const c = await loadConnection(ctx, orgId, connectionId, "linear");
      if (c.status !== "pending")
        throw new RpcError("invalid", "This connection is already set up.");
      try {
        const { code } = await openCredentials<{ code: string }>(ctx, c);
        const tokens = await exchangeLinearCode({ ...linearApp(ctx), code, fetch: ctx.fetch });
        const client = new LinearClient({ accessToken: tokens.accessToken, fetch: ctx.fetch });
        const [org, appUserId] = await Promise.all([client.organization(), client.viewerId()]);
        await updateConnection(ctx, c, {
          credentialsSealed: await sealCredentials(ctx, c, tokens),
          status: "active",
          statusDetail: null,
          lastVerifiedAt: new Date(),
          metadata: {
            ...c.metadata,
            workspaceId: org.id,
            workspaceName: org.name,
            urlKey: org.urlKey,
            // TriageFox's own app user: its description edits are not "human" edits.
            appUserId,
          },
        });
        return { workspaceName: org.name, urlKey: org.urlKey };
      } catch (err) {
        await deleteConnection(ctx, c); // the one-time code is spent either way
        return failWith(ctx, c, "Linear", err);
      }
    },

    // ---- GitHub --------------------------------------------------------------------------
    async "github.complete"({ orgId, connectionId }) {
      const c = await loadConnection(ctx, orgId, connectionId, "github");
      if (c.status !== "pending")
        throw new RpcError("invalid", "This connection is already set up.");
      try {
        const app = githubApp(ctx);
        const { code, installationId } = await openCredentials<{
          code: string;
          installationId: string;
        }>(ctx, c);
        // GitHub warns the installation id in the setup redirect can be forged: accept it only if the
        // person who just signed in can reach that installation (ADR 0020).
        const mine = await githubUserInstallations({
          app,
          code,
          redirectUri: `${ctx.config.APP_URL}/api/connections/github/callback`,
          fetch: ctx.fetch,
        });
        const inst = mine.find((i) => String(i.id) === String(installationId));
        if (!inst)
          throw new RpcError(
            "invalid",
            "That GitHub installation does not belong to the account you signed in with.",
          );
        await githubInstallationToken(app, inst.id, ctx.fetch); // proves the app can act there
        await updateConnection(ctx, c, {
          credentialsSealed: null, // nothing secret to keep: tokens are minted from the app's key
          status: "active",
          statusDetail: null,
          lastVerifiedAt: new Date(),
          metadata: {
            ...c.metadata,
            installationId: String(inst.id),
            account: inst.account.login,
            accountType: inst.account.type,
            repositorySelection: inst.repositorySelection,
            botLogin: `${app.slug}[bot]`,
          },
        });
        return { account: inst.account.login, accountType: inst.account.type };
      } catch (err) {
        await deleteConnection(ctx, c); // the one-time code is spent either way
        if (err instanceof RpcError) throw err;
        return failWith(ctx, c, "GitHub", err);
      }
    },

    async "github.listRepos"({ orgId, connectionId }) {
      const c = await loadConnection(ctx, orgId, connectionId, "github");
      try {
        const repos = await (await githubClient(ctx, c)).listRepos();
        return { repos: repos.map(({ id: _id, ...r }) => r) };
      } catch (err) {
        return failWith(ctx, c, "GitHub", err);
      }
    },

    async "github.listLabels"({ orgId, connectionId, owner, repo }) {
      const c = await loadConnection(ctx, orgId, connectionId, "github");
      try {
        return { labels: await (await githubClient(ctx, c)).listLabels(owner, repo) };
      } catch (err) {
        return failWith(ctx, c, "GitHub", err);
      }
    },

    async "chatwoot.connect"({ orgId, connectionId }) {
      const c = await loadConnection(ctx, orgId, connectionId, "chatwoot");
      if (c.status !== "pending" || !c.credentialsSealed)
        throw new RpcError("invalid", "This connection is already set up.");
      return linkChatwoot(ctx, c, c.credentialsSealed, () => deleteConnection(ctx, c));
    },

    async "chatwoot.reconnect"({ orgId, connectionId, credentialsSealed }) {
      const c = await loadConnection(ctx, orgId, connectionId, "chatwoot");
      if (c.status === "pending")
        throw new RpcError("invalid", "This connection is not set up yet.");
      // The old connection (and the automation on it) stays as it was if the new token fails.
      return linkChatwoot(ctx, c, credentialsSealed, async () => undefined);
    },

    async "chatwoot.inboxes"({ orgId, connectionId }) {
      const c = await loadConnection(ctx, orgId, connectionId, "chatwoot");
      try {
        return { inboxes: await (await chatwootClient(ctx, c)).inboxes() };
      } catch (err) {
        return failWith(ctx, c, "Chatwoot", err);
      }
    },

    async "linear.listTeams"({ orgId, connectionId }) {
      const c = await loadConnection(ctx, orgId, connectionId, "linear");
      try {
        return { teams: await (await linearClient(ctx, c)).listTeams() };
      } catch (err) {
        return failWith(ctx, c, "Linear", err);
      }
    },

    async "linear.teamSetup"({ orgId, connectionId, teamId }) {
      const c = await loadConnection(ctx, orgId, connectionId, "linear");
      try {
        const setup = await (await linearClient(ctx, c)).teamSetup(teamId);
        return {
          ...setup,
          states: setup.states.map((st) => ({ id: st.id, name: st.name, type: st.type })),
        };
      } catch (err) {
        return failWith(ctx, c, "Linear", err);
      }
    },

    // ---- Crisp ---------------------------------------------------------------------------
    async "crisp.linkWithCode"(input) {
      try {
        return await linkCrispWithCode(ctx, crispPlugin(ctx), input);
      } catch (err) {
        return failWith(ctx, null, "Crisp", err);
      }
    },

    async "crisp.verifyWebsite"({ websiteId, token }) {
      const crisp = crispPlugin(ctx);
      try {
        if (!(await crisp.verifyWebsiteToken(websiteId, token))) return { valid: false };
      } catch (err) {
        return failWith(ctx, null, "Crisp", err);
      }
      const websiteName = await crisp.getWebsiteName(websiteId).catch(() => undefined);
      return { valid: true, websiteName };
    },

    // ---- Any connection --------------------------------------------------------------------
    async "connection.check"({ orgId, connectionId }) {
      const c = await loadConnection(
        ctx,
        orgId,
        connectionId,
        await anyProvider(ctx, orgId, connectionId),
      );
      try {
        if (c.provider === "trello") {
          await trello(ctx, (await openCredentials<{ token: string }>(ctx, c)).token).me();
        } else if (c.provider === "jira") {
          await listJiraSites(await jiraAccessToken(ctx, c), ctx.fetch);
        } else if (c.provider === "linear") {
          await (await linearClient(ctx, c)).organization();
        } else if (c.provider === "github") {
          await (await githubClient(ctx, c)).listRepos();
        } else if (c.provider === "chatwoot") {
          await (await chatwootClient(ctx, c)).profile();
        } else {
          try {
            await crispPlugin(ctx).getSubscriptionToken(String(c.metadata.websiteId));
          } catch (err) {
            // For Crisp, "no subscription" means the plugin was uninstalled from that website.
            if (err instanceof ProviderError && (err.kind === "not_found" || err.kind === "auth")) {
              const detail =
                "The TriageFox plugin was uninstalled from this Crisp website. Reinstall it to reconnect.";
              await updateConnection(ctx, c, { status: "revoked", statusDetail: detail });
              return { status: "revoked" as const, detail };
            }
            throw err;
          }
        }
        await updateConnection(ctx, c, {
          status: "active",
          statusDetail: null,
          lastVerifiedAt: new Date(),
        });
        return { status: "active" as const };
      } catch (err) {
        try {
          return await failWith(ctx, c, PROVIDER_LABEL[c.provider], err);
        } catch (e) {
          if (e instanceof RpcError && e.code === "auth_expired")
            return { status: "revoked" as const, detail: e.message };
          throw e;
        }
      }
    },

    async "automation.dryRun"(input) {
      try {
        return await dryRun(
          ctx,
          { crisp: () => crispPlugin(ctx), chatwoot: (c) => chatwootClient(ctx, c) },
          input,
        );
      } catch (err) {
        if (err instanceof AiError) {
          if (err.kind === "auth" || err.kind === "no_quota")
            throw new RpcError("auth_expired", "The OpenAI key was rejected or is out of credit.");
          throw new RpcError("unavailable", "The AI is not responding. Please try again shortly.");
        }
        return failWith(ctx, null, "The chat tool", err);
      }
    },

    /** The AI's own words for one run (reason, priority reason). Sealed at rest, so only the worker can open it. */
    async "ai.explain"({ orgId, aiRunId }) {
      const [run] = await withOrg(ctx.db, orgId, (tx) =>
        tx
          .select({ sealed: schema.aiRuns.rawOutputSealed })
          .from(schema.aiRuns)
          .where(and(eq(schema.aiRuns.id, aiRunId), eq(schema.aiRuns.orgId, orgId))),
      );
      if (!run) throw new RpcError("not_found", "That decision was not found.");
      if (!run.sealed) throw new RpcError("not_found", "The details were removed after 30 days.");
      const opened = JSON.parse(
        await openSecret(
          run.sealed,
          { orgId, recordId: aiRunId, purpose: "ai_run.output" },
          ctx.keyring,
        ),
      ) as { actions?: Record<string, unknown>[] };
      return {
        actions: (opened.actions ?? []).map((a) => ({
          kind: String(a.kind ?? ""),
          title: String(a.title ?? ""),
          summary: String(a.summary ?? ""),
          reason: String(a.reason ?? ""),
          priorityReason: String(a.priorityReason ?? ""),
          type: a.type ? String(a.type) : undefined,
          priority: typeof a.priority === "number" ? a.priority : undefined,
          confidence: typeof a.confidence === "number" ? a.confidence : 0,
        })),
      };
    },

    async "connection.disconnect"({ orgId, connectionId }) {
      const c = await loadConnection(
        ctx,
        orgId,
        connectionId,
        await anyProvider(ctx, orgId, connectionId),
      );
      let revoked = false;
      if (c.provider === "trello" && c.credentialsSealed) {
        // Best effort: if Trello is down or the token is already invalid we still delete our copy.
        try {
          await trello(ctx, (await openCredentials<{ token: string }>(ctx, c)).token).revokeToken();
          revoked = true;
        } catch (err) {
          ctx.log.warn({ connectionId, err: (err as Error).message }, "trello token revoke failed");
        }
      }
      if (c.provider === "linear" && c.credentialsSealed) {
        try {
          const t = await openCredentials<{ refreshToken: string }>(ctx, c);
          await revokeLinearToken(t.refreshToken, ctx.fetch);
          revoked = true;
        } catch (err) {
          ctx.log.warn({ connectionId, err: (err as Error).message }, "linear token revoke failed");
        }
      }
      if (c.provider === "chatwoot" && c.credentialsSealed && c.metadata.webhookId) {
        // Remove our webhook from Chatwoot; the access token itself can only be reset by its owner.
        try {
          await (await chatwootClient(ctx, c)).deleteWebhook(Number(c.metadata.webhookId));
          revoked = true;
        } catch (err) {
          ctx.log.warn(
            { connectionId, err: (err as Error).message },
            "chatwoot webhook removal failed",
          );
        }
      }
      await deleteConnection(ctx, c);
      return { revoked };
    },
  };
}

async function anyProvider(ctx: Ctx, orgId: string, connectionId: string) {
  // Provider is read from the row itself; loadConnection then re-checks it.
  for (const p of ["trello", "jira", "linear", "github", "crisp", "chatwoot"] as const) {
    try {
      await loadConnection(ctx, orgId, connectionId, p);
      return p;
    } catch {
      /* try next */
    }
  }
  throw new RpcError("not_found", "Connection not found.");
}
