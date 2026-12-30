import { createVerify, generateKeyPairSync } from "node:crypto";
import { beforeEach, describe, expect, it } from "vitest";
import {
  forgetGitHubToken,
  GitHubClient,
  githubAppJwt,
  githubAuthorizeUrl,
  githubExternalId,
  githubFilesNote,
  githubInstallationToken,
  githubPem,
  githubUserInstallations,
  ProviderError,
  parseGitHubExternalId,
  publicRepoSafe,
} from "./index";

type Handler = (
  url: URL,
  init: RequestInit,
) => { status?: number; body?: unknown; headers?: Record<string, string>; url?: string };

function fakeFetch(handler: Handler) {
  const calls: { url: URL; init: RequestInit }[] = [];
  const fn = (async (input: string | URL | Request, init: RequestInit = {}) => {
    const url = new URL(String(input));
    calls.push({ url, init });
    const r = handler(url, init);
    const res = new Response(r.body === undefined ? "" : JSON.stringify(r.body), {
      status: r.status ?? 200,
      headers: r.headers,
    });
    if (r.url) Object.defineProperty(res, "url", { value: r.url });
    return res;
  }) as typeof fetch;
  return { fn, calls };
}

const { privateKey, publicKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
const pem = privateKey.export({ type: "pkcs1", format: "pem" }).toString();
const app = { appId: "123", privateKey: pem };

describe("GitHub App auth", () => {
  beforeEach(() => forgetGitHubToken("123", 9));

  it("signs a short app JWT that GitHub can verify, issued a minute in the past", () => {
    const now = Date.UTC(2026, 11, 20, 12);
    const jwt = githubAppJwt(app, now);
    const [h, p, s] = jwt.split(".") as [string, string, string];
    const v = createVerify("RSA-SHA256");
    v.update(`${h}.${p}`);
    expect(v.verify(publicKey, Buffer.from(s, "base64url"))).toBe(true);
    const claims = JSON.parse(Buffer.from(p, "base64url").toString());
    expect(claims.iss).toBe("123");
    expect(claims.iat).toBe(now / 1000 - 60);
    expect(claims.exp - claims.iat).toBeLessThanOrEqual(600);
  });

  it("accepts the private key as PEM, PEM with \\n, or base64", () => {
    expect(githubPem(pem)).toBe(pem.trim());
    expect(githubPem(pem.trim().replace(/\n/g, "\\n"))).toBe(pem.trim());
    expect(githubPem(Buffer.from(pem).toString("base64"))).toBe(pem);
  });

  it("caches installation tokens until shortly before they expire", async () => {
    let minted = 0;
    const { fn } = fakeFetch((url) => {
      expect(url.pathname).toBe("/app/installations/9/access_tokens");
      minted++;
      return {
        status: 201,
        body: { token: `t${minted}`, expires_at: new Date(Date.now() + 3600_000).toISOString() },
      };
    });
    expect(await githubInstallationToken(app, 9, fn)).toBe("t1");
    expect(await githubInstallationToken(app, 9, fn)).toBe("t1");
    expect(minted).toBe(1);
  });

  it("treats an uninstalled or suspended app as lost access", async () => {
    for (const status of [404, 403]) {
      forgetGitHubToken("123", 9);
      const { fn } = fakeFetch(() => ({ status, body: { message: "x" } }));
      await expect(githubInstallationToken(app, 9, fn)).rejects.toMatchObject({ kind: "auth" });
    }
  });

  it("asks the installer to sign in with our state, then lists their installations and drops the token", async () => {
    const u = new URL(
      githubAuthorizeUrl({ clientId: "Iv1.c", redirectUri: "https://x/cb", state: "S" }),
    );
    expect(u.origin + u.pathname).toBe("https://github.com/login/oauth/authorize");
    expect(u.searchParams.get("state")).toBe("S");

    const { fn, calls } = fakeFetch((url, init) => {
      if (url.pathname === "/login/oauth/access_token") {
        expect(JSON.parse(String(init.body))).toMatchObject({ code: "c0de", client_id: "Iv1.c" });
        return { body: { access_token: "ghu_user" } };
      }
      if (url.pathname === "/user/installations") {
        expect(new Headers(init.headers).get("authorization")).toBe("Bearer ghu_user");
        return {
          body: {
            installations: [
              {
                id: 9,
                account: { login: "acme", type: "Organization" },
                repository_selection: "selected",
              },
            ],
          },
        };
      }
      if (url.pathname === "/applications/Iv1.c/token") return { status: 204 };
      throw new Error(`unexpected ${url}`);
    });
    const list = await githubUserInstallations({
      app: { clientId: "Iv1.c", clientSecret: "s" },
      code: "c0de",
      redirectUri: "https://x/cb",
      fetch: fn,
    });
    expect(list).toEqual([
      { id: 9, account: { login: "acme", type: "Organization" }, repositorySelection: "selected" },
    ]);
    expect(calls.at(-1)?.init.method).toBe("DELETE");
  });

  it("refuses a spent sign-in code", async () => {
    const { fn } = fakeFetch(() => ({ body: { error: "bad_verification_code" } }));
    await expect(
      githubUserInstallations({
        app: { clientId: "c", clientSecret: "s" },
        code: "old",
        redirectUri: "https://x/cb",
        fetch: fn,
      }),
    ).rejects.toMatchObject({ kind: "auth" });
  });
});

describe("GitHubClient", () => {
  it("creates an issue with labels and returns its address", async () => {
    const { fn, calls } = fakeFetch(() => ({
      status: 201,
      body: { number: 42, html_url: "https://github.com/acme/app/issues/42" },
    }));
    const ref = await new GitHubClient({ token: "ghs", fetch: fn }).createIssue("acme", "app", {
      title: "Checkout broken",
      body: "## Summary",
      labels: ["bug", "P4 High"],
    });
    expect(ref).toEqual({
      number: 42,
      url: "https://github.com/acme/app/issues/42",
      repo: "acme/app",
    });
    expect(calls[0]?.url.pathname).toBe("/repos/acme/app/issues");
    expect(new Headers(calls[0]?.init.headers).get("authorization")).toBe("token ghs");
    expect(githubExternalId(ref)).toBe("acme/app#42");
  });

  it("follows a transferred issue to its new repository, and reports a deleted one as gone", async () => {
    const moved = fakeFetch(() => ({
      url: "https://api.github.com/repos/acme/new-home/issues/7",
      body: {
        number: 7,
        html_url: "https://github.com/acme/new-home/issues/7",
        state: "closed",
        body: "x",
        labels: [{ name: "bug" }],
      },
    }));
    expect(
      await new GitHubClient({ token: "t", fetch: moved.fn }).getIssue("acme", "app", 42),
    ).toEqual({
      number: 7,
      url: "https://github.com/acme/new-home/issues/7",
      repo: "acme/new-home",
      closed: true,
      body: "x",
      labels: ["bug"],
    });
    for (const status of [404, 410]) {
      const gone = fakeFetch(() => ({ status, body: { message: "gone" } }));
      expect(
        await new GitHubClient({ token: "t", fetch: gone.fn }).getIssue("a", "b", 1),
      ).toBeNull();
    }
  });

  it("maps rate limits (including GitHub's 403 kind) to a wait, and other errors by status", async () => {
    const limited = fakeFetch(() => ({
      status: 403,
      body: { message: "API rate limit exceeded" },
      headers: { "x-ratelimit-remaining": "0", "retry-after": "30" },
    }));
    await expect(
      new GitHubClient({ token: "t", fetch: limited.fn }).addComment("a", "b", 1, "hi"),
    ).rejects.toMatchObject({ kind: "rate_limited", retryAfterSec: 30 });
    const denied = fakeFetch(() => ({
      status: 403,
      body: { message: "Resource not accessible by integration" },
    }));
    const err = await new GitHubClient({ token: "t", fetch: denied.fn })
      .addComment("a", "b", 1, "hi")
      .catch((e) => e);
    expect(err).toBeInstanceOf(ProviderError);
    expect(err.kind).toBe("auth");
  });

  it("treats an existing label as fine", async () => {
    const { fn } = fakeFetch(() => ({ status: 422, body: { message: "already_exists" } }));
    await expect(
      new GitHubClient({ token: "t", fetch: fn }).createLabel("a", "b", {
        name: "bug",
        color: "d73a4a",
      }),
    ).resolves.toBeUndefined();
  });

  it("reads who last edited the description", async () => {
    const { fn } = fakeFetch(() => ({
      body: {
        data: {
          repository: {
            issue: { lastEditedAt: "2026-12-20T10:00:00Z", editor: { login: "jane" } },
          },
        },
      },
    }));
    expect(await new GitHubClient({ token: "t", fetch: fn }).lastBodyEdit("a", "b", 1)).toEqual({
      login: "jane",
      at: "2026-12-20T10:00:00Z",
    });
    const never = fakeFetch(() => ({
      body: { data: { repository: { issue: { lastEditedAt: null, editor: null } } } },
    }));
    expect(
      await new GitHubClient({ token: "t", fetch: never.fn }).lastBodyEdit("a", "b", 1),
    ).toBeNull();
  });
});

describe("public repositories and ids", () => {
  it("removes the conversation link and customer names, keeping counts", () => {
    const body =
      "## Summary\nBroken\n---\nType: Bug\nReported by Jane Doe, Bob\nSource: https://app.crisp.chat/x\nCreated by TriageFox";
    const safe = publicRepoSafe(body);
    expect(safe).not.toContain("Jane");
    expect(safe).not.toContain("crisp.chat");
    expect(safe).toContain("Reported by a customer");
    expect(publicRepoSafe("Reported by 3 customers")).toBe("Reported by 3 customers");
  });

  it("describes files instead of attaching them", () => {
    expect(githubFilesNote(0)).toBe("");
    expect(githubFilesNote(2)).toBe("The customer attached 2 files in the conversation.");
    expect(githubFilesNote(1, "https://c/x")).toContain("[conversation](https://c/x)");
    expect(githubFilesNote(1, "https://c/x")).toContain("See it in");
    expect(githubFilesNote(3, "https://c/x")).toContain("See them in");
  });

  it("parses stored issue ids and refuses anything else", () => {
    expect(parseGitHubExternalId("acme/app#42")).toEqual({
      owner: "acme",
      name: "app",
      number: 42,
    });
    expect(() => parseGitHubExternalId("acme/app")).toThrow();
  });
});
