import { createSign } from "node:crypto";
import { type FetchLike, ProviderError } from "./http";

const API = "https://api.github.com";
const WEB = "https://github.com";

/**
 * GitHub Issues as a destination (ADR 0020). TriageFox is a GitHub App: the customer installs it on the
 * repositories they choose, issues are created by `<slug>[bot]`, and the worker mints one-hour
 * installation tokens with the app's private key. There are no per-customer secrets to store.
 */
export interface GitHubAppConfig {
  appId: string;
  /** The app's URL name: github.com/apps/<slug>, and the bot login `<slug>[bot]`. */
  slug: string;
  clientId: string;
  clientSecret: string;
  /** PEM, or the PEM base64-encoded (easier to keep on one line in an .env file). */
  privateKey: string;
}

/** Where "Connect GitHub" sends the customer: GitHub's page to install the app on chosen repositories. */
export function githubInstallUrl(slug: string) {
  return `${WEB}/apps/${encodeURIComponent(slug)}/installations/new`;
}

/**
 * After the install, the customer signs in to GitHub once so we can prove the installation is theirs
 * (GitHub warns the `installation_id` it sends to the setup URL can be forged).
 */
export function githubAuthorizeUrl(opts: { clientId: string; redirectUri: string; state: string }) {
  const url = new URL(`${WEB}/login/oauth/authorize`);
  url.search = new URLSearchParams({
    client_id: opts.clientId,
    redirect_uri: opts.redirectUri,
    state: opts.state,
    allow_signup: "false",
  }).toString();
  return url.toString();
}

export function githubPem(key: string) {
  const k = key.trim();
  if (k.includes("BEGIN")) return k.replace(/\\n/g, "\n");
  return Buffer.from(k, "base64").toString("utf8");
}

const b64url = (s: string | Buffer) => Buffer.from(s).toString("base64url");

/** The short-lived JWT that authenticates as the app itself (RS256, at most 10 minutes). */
export function githubAppJwt(app: Pick<GitHubAppConfig, "appId" | "privateKey">, now = Date.now()) {
  const iat = Math.floor(now / 1000) - 60; // GitHub allows for clock drift this way
  const header = b64url(JSON.stringify({ alg: "RS256", typ: "JWT" }));
  const payload = b64url(JSON.stringify({ iat, exp: iat + 540, iss: app.appId }));
  const signer = createSign("RSA-SHA256");
  signer.update(`${header}.${payload}`);
  return `${header}.${payload}.${b64url(signer.sign(githubPem(app.privateKey)))}`;
}

/** Maps a GitHub response to our error kinds. A 403 is a rate limit only when GitHub says so. */
export function classifyGitHub(res: Response, text: string): ProviderError {
  const retry = Number(res.headers.get("retry-after"));
  const reset = Number(res.headers.get("x-ratelimit-reset"));
  const limited =
    res.status === 429 ||
    (res.status === 403 &&
      (res.headers.get("x-ratelimit-remaining") === "0" || /rate limit/i.test(text)));
  if (limited) {
    const wait =
      Number.isFinite(retry) && retry > 0
        ? retry
        : Number.isFinite(reset) && reset > 0
          ? Math.max(1, reset - Math.floor(Date.now() / 1000))
          : 60;
    return new ProviderError("github", "rate_limited", "github rate limit", res.status, wait);
  }
  const kind =
    res.status === 401 || res.status === 403
      ? "auth"
      : res.status === 404 || res.status === 410
        ? "not_found"
        : res.status >= 500
          ? "unavailable"
          : "invalid";
  return new ProviderError("github", kind, `github responded ${res.status}`, res.status);
}

async function call<T>(
  fetchImpl: FetchLike,
  url: string,
  init: RequestInit & { token?: string; bearer?: string } = {},
): Promise<{ data: T; url: string }> {
  const headers = new Headers(init.headers);
  headers.set("accept", "application/vnd.github+json");
  headers.set("x-github-api-version", "2022-11-28");
  headers.set("user-agent", "TriageFox");
  if (init.token) headers.set("authorization", `token ${init.token}`);
  if (init.bearer) headers.set("authorization", `Bearer ${init.bearer}`);
  if (init.body && !headers.has("content-type")) headers.set("content-type", "application/json");
  let res: Response;
  try {
    res = await fetchImpl(url, { ...init, headers, signal: AbortSignal.timeout(20_000) });
  } catch (err) {
    throw new ProviderError(
      "github",
      "unavailable",
      `github is unreachable: ${(err as Error).message}`,
    );
  }
  const text = await res.text();
  if (!res.ok) throw classifyGitHub(res, text);
  let data: T;
  try {
    data = (text ? JSON.parse(text) : undefined) as T;
  } catch {
    throw new ProviderError("github", "invalid", "github returned a non-JSON response", res.status);
  }
  // A transferred issue redirects; fetch follows it and `res.url` is the new address.
  return { data, url: res.url || url };
}

export interface GitHubInstallation {
  id: number;
  account: { login: string; type: string };
  repositorySelection: "all" | "selected";
}

/** Exchanges the sign-in code, lists the installations that person can reach, then drops their token. */
export async function githubUserInstallations(opts: {
  app: Pick<GitHubAppConfig, "clientId" | "clientSecret">;
  code: string;
  redirectUri: string;
  fetch?: FetchLike;
}): Promise<GitHubInstallation[]> {
  const f = opts.fetch ?? fetch;
  const { data } = await call<{ access_token?: string; error?: string }>(
    f,
    `${WEB}/login/oauth/access_token`,
    {
      method: "POST",
      headers: { accept: "application/json" },
      body: JSON.stringify({
        client_id: opts.app.clientId,
        client_secret: opts.app.clientSecret,
        code: opts.code,
        redirect_uri: opts.redirectUri,
      }),
    },
  );
  // GitHub answers 200 with `error: bad_verification_code` for a spent or wrong code.
  if (!data.access_token) throw new ProviderError("github", "auth", "github refused the code");
  const userToken = data.access_token;
  try {
    const found: GitHubInstallation[] = [];
    for (let page = 1; page <= 10; page++) {
      const { data: d } = await call<{
        installations: {
          id: number;
          account: { login: string; type: string } | null;
          repository_selection: "all" | "selected";
        }[];
      }>(f, `${API}/user/installations?per_page=100&page=${page}`, { bearer: userToken });
      for (const i of d.installations)
        found.push({
          id: i.id,
          account: i.account ?? { login: "", type: "" },
          repositorySelection: i.repository_selection,
        });
      if (d.installations.length < 100) break;
    }
    return found;
  } finally {
    // We only needed the token for that one question.
    await call(f, `${API}/applications/${encodeURIComponent(opts.app.clientId)}/token`, {
      method: "DELETE",
      headers: {
        authorization: `Basic ${Buffer.from(`${opts.app.clientId}:${opts.app.clientSecret}`).toString("base64")}`,
      },
      body: JSON.stringify({ access_token: userToken }),
    }).catch(() => undefined);
  }
}

/** Installation tokens last an hour; keep each until five minutes before it expires. */
const tokenCache = new Map<string, { token: string; expiresAt: number }>();

export async function githubInstallationToken(
  app: Pick<GitHubAppConfig, "appId" | "privateKey">,
  installationId: number | string,
  fetchImpl: FetchLike = fetch,
): Promise<string> {
  const key = `${app.appId}:${installationId}`;
  const hit = tokenCache.get(key);
  if (hit && hit.expiresAt - Date.now() > 5 * 60_000) return hit.token;
  try {
    const { data } = await call<{ token: string; expires_at: string }>(
      fetchImpl,
      `${API}/app/installations/${encodeURIComponent(String(installationId))}/access_tokens`,
      { method: "POST", bearer: githubAppJwt(app) },
    );
    tokenCache.set(key, { token: data.token, expiresAt: Date.parse(data.expires_at) });
    return data.token;
  } catch (err) {
    // An uninstalled (404) or suspended (403) installation means the customer took access away.
    if (err instanceof ProviderError && (err.kind === "not_found" || err.kind === "auth"))
      throw new ProviderError("github", "auth", "the GitHub App was uninstalled", err.status);
    throw err;
  }
}

/** Forget a cached token (tests, and after GitHub refuses one). */
export function forgetGitHubToken(appId: string, installationId: number | string) {
  tokenCache.delete(`${appId}:${installationId}`);
}

export interface GitHubRepo {
  id: number;
  owner: string;
  name: string;
  fullName: string;
  private: boolean;
  hasIssues: boolean;
  archived: boolean;
}
export interface GitHubLabel {
  name: string;
  color: string;
}
export interface GitHubIssueRef {
  number: number;
  url: string;
  /** owner/name: changes when the issue is transferred. */
  repo: string;
}
export interface GitHubIssueState {
  number: number;
  url: string;
  repo: string;
  closed: boolean;
  body: string;
  labels: string[];
}

/** The `owner/name#number` id we store for an issue. */
export const githubExternalId = (ref: { repo: string; number: number }) =>
  `${ref.repo}#${ref.number}`;
export function parseGitHubExternalId(id: string) {
  const m = /^([^/\s]+)\/([^#\s]+)#(\d+)$/.exec(id);
  if (!m) throw new ProviderError("github", "invalid", "not a GitHub issue id");
  return { owner: m[1] as string, name: m[2] as string, number: Number(m[3]) };
}

const repoFromUrl = (apiUrl: string) => {
  const m = /\/repos\/([^/]+)\/([^/]+)\/issues\/\d+/.exec(new URL(apiUrl).pathname);
  return m ? `${m[1]}/${m[2]}` : undefined;
};

/** The parts of GitHub's REST and GraphQL APIs TriageFox uses, acting as one installation. */
export class GitHubClient {
  private readonly f: FetchLike;
  private readonly base: string;
  constructor(private readonly opts: { token: string; fetch?: FetchLike; baseUrl?: string }) {
    this.f = opts.fetch ?? fetch;
    this.base = opts.baseUrl ?? API;
  }

  private req<T>(path: string, init: RequestInit = {}) {
    return call<T>(this.f, `${this.base}${path}`, { ...init, token: this.opts.token });
  }
  private repoPath(owner: string, name: string) {
    return `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(name)}`;
  }

  /** Repositories this installation may use (the customer's choice at install). */
  async listRepos(): Promise<GitHubRepo[]> {
    const out: GitHubRepo[] = [];
    for (let page = 1; page <= 20; page++) {
      const { data } = await this.req<{
        repositories: {
          id: number;
          name: string;
          full_name: string;
          owner: { login: string };
          private: boolean;
          has_issues: boolean;
          archived: boolean;
        }[];
      }>(`/installation/repositories?per_page=100&page=${page}`);
      for (const r of data.repositories)
        out.push({
          id: r.id,
          owner: r.owner.login,
          name: r.name,
          fullName: r.full_name,
          private: r.private,
          hasIssues: r.has_issues,
          archived: r.archived,
        });
      if (data.repositories.length < 100) break;
    }
    return out;
  }

  async getRepo(owner: string, name: string) {
    const { data } = await this.req<{ private: boolean; has_issues: boolean; archived: boolean }>(
      this.repoPath(owner, name),
    );
    return { private: data.private, hasIssues: data.has_issues, archived: data.archived };
  }

  async listLabels(owner: string, name: string): Promise<GitHubLabel[]> {
    const out: GitHubLabel[] = [];
    for (let page = 1; page <= 10; page++) {
      const { data } = await this.req<{ name: string; color: string }[]>(
        `${this.repoPath(owner, name)}/labels?per_page=100&page=${page}`,
      );
      for (const l of data) out.push({ name: l.name, color: l.color });
      if (data.length < 100) break;
    }
    return out;
  }

  /** Creates a label; one that already exists (422) is fine. */
  async createLabel(owner: string, name: string, label: GitHubLabel & { description?: string }) {
    try {
      await this.req(`${this.repoPath(owner, name)}/labels`, {
        method: "POST",
        body: JSON.stringify(label),
      });
    } catch (err) {
      if (err instanceof ProviderError && err.status === 422) return;
      throw err;
    }
  }

  async createIssue(
    owner: string,
    name: string,
    input: { title: string; body: string; labels: string[] },
  ): Promise<GitHubIssueRef> {
    const { data } = await this.req<{ number: number; html_url: string }>(
      `${this.repoPath(owner, name)}/issues`,
      { method: "POST", body: JSON.stringify(input) },
    );
    return { number: data.number, url: data.html_url, repo: `${owner}/${name}` };
  }

  /** The issue's current state and location, or null when it was deleted or is no longer reachable. */
  async getIssue(owner: string, name: string, number: number): Promise<GitHubIssueState | null> {
    try {
      const { data, url } = await this.req<{
        number: number;
        html_url: string;
        state: "open" | "closed";
        body: string | null;
        labels: ({ name: string } | string)[];
      }>(`${this.repoPath(owner, name)}/issues/${number}`);
      return {
        number: data.number,
        url: data.html_url,
        repo: repoFromUrl(url) ?? `${owner}/${name}`,
        closed: data.state === "closed",
        body: data.body ?? "",
        labels: data.labels.map((l) => (typeof l === "string" ? l : l.name)),
      };
    } catch (err) {
      if (err instanceof ProviderError && err.kind === "not_found") return null;
      throw err;
    }
  }

  async updateIssue(
    owner: string,
    name: string,
    number: number,
    patch: { body?: string; labels?: string[] },
  ) {
    await this.req(`${this.repoPath(owner, name)}/issues/${number}`, {
      method: "PATCH",
      body: JSON.stringify(patch),
    });
  }

  async addComment(owner: string, name: string, number: number, body: string) {
    await this.req(`${this.repoPath(owner, name)}/issues/${number}/comments`, {
      method: "POST",
      body: JSON.stringify({ body }),
    });
  }

  /** Who last edited the issue's description, and when (null when nobody has edited it since creation). */
  async lastBodyEdit(
    owner: string,
    name: string,
    number: number,
  ): Promise<{ login: string; at: string } | null> {
    const { data } = await this.req<{
      data?: {
        repository: {
          issue: { lastEditedAt: string | null; editor: { login: string } | null } | null;
        } | null;
      };
      errors?: { message: string }[];
    }>("/graphql", {
      method: "POST",
      body: JSON.stringify({
        query:
          "query($o:String!,$n:String!,$i:Int!){repository(owner:$o,name:$n){issue(number:$i){lastEditedAt editor{login}}}}",
        variables: { o: owner, n: name, i: number },
      }),
    });
    if (data.errors?.length) throw new ProviderError("github", "invalid", "github graphql error");
    const issue = data.data?.repository?.issue;
    if (!issue?.lastEditedAt) return null;
    return { login: issue.editor?.login ?? "", at: issue.lastEditedAt };
  }
}

/** Default label colours (hex, no #), matching the Trello colours used for priorities and types. */
export const GITHUB_PRIORITY_COLORS: Record<number, string> = {
  5: "d73a4a",
  4: "f08c00",
  3: "fbca04",
  2: "a2eeef",
  1: "0e8a16",
};

/**
 * Takes out what must never reach a public repository: the "Source:" link and a customer's name in
 * "Reported by" (counts stay). Used on everything we write to a public repo (ADR 0020).
 */
export function publicRepoSafe(markdown: string): string {
  return markdown
    .replace(/^Source: .*$\n?/gm, "")
    .replace(
      /^Reported by (.*)$/gm,
      (_m, who: string) =>
        `Reported by ${/^\d+ customers?$/.test(who.trim()) ? who.trim() : "a customer"}`,
    );
}

/** The note that replaces files in a GitHub issue: GitHub has no API to attach files (ADR 0020). */
export function githubFilesNote(count: number, conversationUrl?: string) {
  if (count <= 0) return "";
  const what = count === 1 ? "1 file" : `${count} files`;
  return conversationUrl
    ? `The customer attached ${what}. See ${count === 1 ? "it" : "them"} in the [conversation](${conversationUrl}).`
    : `The customer attached ${what} in the conversation.`;
}
