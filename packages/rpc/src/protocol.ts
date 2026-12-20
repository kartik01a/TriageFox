import { z } from "zod";

/**
 * The web app never holds decrypted credentials. Anything that needs a customer's token runs in the
 * worker, which the web app asks through this typed request/response protocol (docs/security.md §3).
 * Every result is parsed through its schema on the worker side, so unexpected fields (such as a
 * token) are stripped before they can reach the web app.
 */

const orgConn = { orgId: z.string().min(1), connectionId: z.uuid() };

export const rpcMethods = {
  "trello.verify": {
    input: z.object(orgConn),
    output: z.object({ username: z.string(), fullName: z.string() }),
  },
  "trello.listBoards": {
    input: z.object(orgConn),
    output: z.object({ boards: z.array(z.object({ id: z.string(), name: z.string() })) }),
  },
  "trello.listLists": {
    input: z.object({ ...orgConn, boardId: z.string().min(1) }),
    output: z.object({ lists: z.array(z.object({ id: z.string(), name: z.string() })) }),
  },
  "trello.listLabels": {
    input: z.object({ ...orgConn, boardId: z.string().min(1) }),
    output: z.object({
      labels: z.array(z.object({ id: z.string(), name: z.string(), color: z.string().nullable() })),
    }),
  },
  "trello.createLabel": {
    input: z.object({
      ...orgConn,
      boardId: z.string().min(1),
      name: z.string().trim().min(1).max(100),
      // Checked against Trello's colour list by the web route.
      color: z.string().regex(/^[a-z_]{1,20}$/),
    }),
    output: z.object({ id: z.string(), name: z.string(), color: z.string().nullable() }),
  },
  "jira.listLabels": {
    input: z.object({ ...orgConn, cloudId: z.string().min(1) }),
    output: z.object({ labels: z.array(z.string()) }),
  },
  "jira.complete": {
    input: z.object(orgConn),
    output: z.object({
      sites: z.array(z.object({ id: z.string(), name: z.string(), url: z.string() })),
    }),
  },
  "jira.listProjects": {
    input: z.object({ ...orgConn, cloudId: z.string().min(1) }),
    output: z.object({
      projects: z.array(z.object({ id: z.string(), key: z.string(), name: z.string() })),
    }),
  },
  "jira.projectSetup": {
    input: z.object({ ...orgConn, cloudId: z.string().min(1), projectKey: z.string().min(1) }),
    output: z.object({
      issueTypes: z.array(
        z.object({
          id: z.string(),
          name: z.string(),
          subtask: z.boolean(),
          blockingFields: z.array(z.object({ id: z.string(), name: z.string() })),
          hasPriority: z.boolean(),
          hasDueDate: z.boolean(),
        }),
      ),
      priorities: z.array(z.object({ id: z.string(), name: z.string() })),
    }),
  },
  "linear.complete": {
    input: z.object(orgConn),
    output: z.object({ workspaceName: z.string(), urlKey: z.string() }),
  },
  "linear.listTeams": {
    input: z.object(orgConn),
    output: z.object({
      teams: z.array(
        z.object({ id: z.string(), key: z.string(), name: z.string(), triageEnabled: z.boolean() }),
      ),
    }),
  },
  "linear.teamSetup": {
    input: z.object({ ...orgConn, teamId: z.string().min(1).max(100) }),
    output: z.object({
      triageEnabled: z.boolean(),
      states: z.array(z.object({ id: z.string(), name: z.string(), type: z.string() })),
      projects: z.array(z.object({ id: z.string(), name: z.string() })),
      labels: z.array(z.object({ id: z.string(), name: z.string(), color: z.string().nullable() })),
    }),
  },
  "github.complete": {
    input: z.object(orgConn),
    output: z.object({ account: z.string(), accountType: z.string() }),
  },
  "github.listRepos": {
    input: z.object(orgConn),
    output: z.object({
      repos: z.array(
        z.object({
          owner: z.string(),
          name: z.string(),
          fullName: z.string(),
          private: z.boolean(),
          hasIssues: z.boolean(),
          archived: z.boolean(),
        }),
      ),
    }),
  },
  "github.listLabels": {
    input: z.object({
      ...orgConn,
      owner: z.string().min(1).max(100),
      repo: z.string().min(1).max(100),
    }),
    output: z.object({ labels: z.array(z.object({ name: z.string(), color: z.string() })) }),
  },
  "slack.complete": {
    input: z.object(orgConn),
    output: z.object({ teamName: z.string() }),
  },
  "slack.listChannels": {
    input: z.object(orgConn),
    output: z.object({
      channels: z.array(
        z.object({
          id: z.string(),
          name: z.string(),
          isPrivate: z.boolean(),
          isMember: z.boolean(),
        }),
      ),
    }),
  },
  "slack.useChannel": {
    input: z.object({ ...orgConn, channelId: z.string().regex(/^[CG][A-Z0-9]{2,30}$/) }),
    output: z.object({ id: z.string(), name: z.string(), isPrivate: z.boolean() }),
  },
  "discord.connect": {
    input: z.object(orgConn),
    // Never the webhook address: it is the secret.
    output: z.object({ name: z.string(), channelType: z.enum(["forum", "text"]) }),
  },
  "destination.test": {
    input: z.object(orgConn),
    output: z.object({ sent: z.boolean() }),
  },
  "chatwoot.connect": {
    input: z.object(orgConn),
    output: z.object({
      accountName: z.string(),
      inboxes: z.array(z.object({ id: z.number(), name: z.string(), channelType: z.string() })),
    }),
  },
  "chatwoot.reconnect": {
    // The new token, sealed by the web app for this connection; only the worker can open it.
    input: z.object({ ...orgConn, credentialsSealed: z.string().min(1).max(4000) }),
    output: z.object({
      accountName: z.string(),
      inboxes: z.array(z.object({ id: z.number(), name: z.string(), channelType: z.string() })),
    }),
  },
  "chatwoot.inboxes": {
    input: z.object(orgConn),
    output: z.object({
      inboxes: z.array(z.object({ id: z.number(), name: z.string(), channelType: z.string() })),
    }),
  },
  "crisp.verifyWebsite": {
    input: z.object({ websiteId: z.string().min(1), token: z.string().min(1).max(200) }),
    output: z.object({ valid: z.boolean(), websiteName: z.string().optional() }),
  },
  "crisp.linkWithCode": {
    // From our settings page inside Crisp: link this website to the workspace that made the code.
    input: z.object({
      websiteId: z.string().min(1),
      token: z.string().min(1).max(200),
      code: z.string().min(1).max(40),
    }),
    output: z.object({
      status: z.enum(["linked", "taken", "bad_code", "invalid"]),
      websiteName: z.string().optional(),
      workspaceName: z.string().optional(),
    }),
  },
  "connection.check": {
    input: z.object(orgConn),
    output: z.object({
      status: z.enum(["pending", "active", "error", "revoked"]),
      detail: z.string().optional(),
    }),
  },
  "automation.dryRun": {
    input: z.object({ orgId: z.string().min(1), automationId: z.uuid() }),
    output: z.object({
      analysed: z.number(),
      results: z.array(
        z.object({
          when: z.number(),
          snippet: z.string(),
          conversationUrl: z.string(),
          decision: z.enum(["create", "update", "duplicate_of", "no_action"]),
          category: z.string().optional(),
          type: z.string().optional(),
          priority: z.number().optional(),
          title: z.string(),
          bodyPreview: z.string(),
          reason: z.string(),
          confidence: z.number(),
          needsReview: z.boolean(),
          dueDate: z.string().nullable(),
        }),
      ),
    }),
  },
  "ai.explain": {
    input: z.object({ orgId: z.string().min(1), aiRunId: z.uuid() }),
    output: z.object({
      actions: z.array(
        z.object({
          kind: z.string(),
          title: z.string(),
          summary: z.string(),
          reason: z.string(),
          priorityReason: z.string(),
          type: z.string().optional(),
          priority: z.number().optional(),
          confidence: z.number(),
        }),
      ),
    }),
  },
  "connection.disconnect": {
    input: z.object(orgConn),
    output: z.object({ revoked: z.boolean() }),
  },
} as const;

export type RpcMethod = keyof typeof rpcMethods;
export type RpcInput<M extends RpcMethod> = z.input<(typeof rpcMethods)[M]["input"]>;
export type RpcOutput<M extends RpcMethod> = z.output<(typeof rpcMethods)[M]["output"]>;

export const RPC_QUEUE = "rpc";

export type RpcErrorCode =
  | "auth_expired" // the provider no longer accepts the stored credentials
  | "not_found"
  | "rate_limited"
  | "unavailable"
  | "invalid"
  | "not_configured" // the platform has no credentials for this provider
  | "forbidden"
  | "internal";

export type RpcEnvelope<T> =
  | { ok: true; data: T }
  | { ok: false; error: { code: RpcErrorCode; message: string } };

/** Thrown by handlers (worker side) and by the client when the worker reports a failure. */
export class RpcError extends Error {
  constructor(
    readonly code: RpcErrorCode,
    message: string,
  ) {
    super(message);
    this.name = "RpcError";
  }
}
