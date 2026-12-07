import { CRISP_WEBSITE_ID } from "@triagefox/connectors";
import { isCrispWebsiteLinked } from "@triagefox/pipeline";
import type { Metadata } from "next";
import { Wordmark } from "@/components/fox-logo";
import { buttonVariants } from "@/components/ui/button";
import { db } from "@/lib/db";
import { currentIp } from "@/lib/ip";
import { createRateLimiter } from "@/lib/rate-limit";
import { rpc } from "@/lib/rpc";

export const metadata: Metadata = { title: "TriageFox for Crisp", robots: { index: false } };

const limiter = createRateLimiter({ limit: 20, windowMs: 60_000 });

const RESULTS: Record<string, string> = {
  bad_code: "That code isn't valid or has expired. Get a new one in TriageFox and try again.",
  taken: "This Crisp website is already linked to another TriageFox workspace.",
  invalid: "Crisp couldn't confirm this website. Reload this page from inside Crisp.",
  busy: "Too many attempts. Please wait a minute.",
  error: "Something went wrong. Please try again in a moment.",
};

/**
 * Our plugin's settings page, shown INSIDE Crisp (at install, and as its widget). Crisp appends the
 * website id and a per-website token; the worker checks the token against Crisp's API. The owner links
 * the website by typing the one-time code from TriageFox (ADR 0019); the form answers in this same
 * frame. Nothing here opens a new tab or window: Crisp's iframe sandbox carries over to them and the
 * browser then blocks our pages.
 */
export default async function CrispLinkPage({
  searchParams,
}: {
  searchParams: Promise<{ website_id?: string; token?: string; result?: string }>;
}) {
  const { website_id: websiteId, token, result } = await searchParams;
  let state: "invalid" | "busy" | "error" | { name?: string; linked: boolean } = "invalid";

  if (websiteId && token && CRISP_WEBSITE_ID.test(websiteId)) {
    if (!limiter.allow(await currentIp())) state = "busy";
    else {
      try {
        const res = await rpc().call("crisp.verifyWebsite", { websiteId, token });
        if (res.valid)
          state = { name: res.websiteName, linked: await isCrispWebsiteLinked(db(), websiteId) };
      } catch {
        state = "error";
      }
    }
  }

  return (
    <main className="flex min-h-dvh flex-col items-center justify-center gap-5 px-6 py-10 text-center">
      <Wordmark />
      {typeof state === "object" ? (
        state.linked ? (
          <>
            <p className="max-w-sm text-sm font-medium text-success" role="status">
              {result === "linked" ? "Connected. You can close this." : "Connected"}
            </p>
            <p className="max-w-sm text-sm text-muted-foreground">
              Chats on <strong className="text-foreground">{state.name ?? "this website"}</strong>{" "}
              are read by TriageFox and real issues become tickets in your tools. Manage it at
              triagefox.com.
            </p>
          </>
        ) : (
          <>
            <p className="max-w-sm text-sm text-muted-foreground">
              <strong className="text-foreground">{state.name ?? "This website"}</strong> isn't
              linked to a TriageFox workspace yet.
            </p>
            {result && result !== "linked" && (
              <p className="max-w-sm text-sm text-danger" role="alert">
                {RESULTS[result] ?? RESULTS.error}
              </p>
            )}
            <form
              method="post"
              action="/crisp/link/connect"
              className="flex w-full max-w-xs flex-col gap-3 text-left"
            >
              <input type="hidden" name="website_id" value={websiteId} />
              <input type="hidden" name="token" value={token} />
              <label htmlFor="code" className="text-sm font-medium">
                Connection code
              </label>
              <input
                id="code"
                name="code"
                required
                autoComplete="off"
                spellCheck={false}
                placeholder="TF-XXXX-XXXX"
                className="h-11 w-full rounded-lg border border-input bg-card px-3 font-mono text-sm uppercase tracking-wider"
              />
              <button type="submit" className={buttonVariants({ size: "md" })}>
                Connect
              </button>
            </form>
            <p className="max-w-xs text-xs text-muted-foreground">
              Get the code at triagefox.com: sign in, open Connections and choose Connect Crisp.
            </p>
          </>
        )
      ) : (
        <p className="max-w-sm text-sm text-muted-foreground" role="alert">
          {state === "busy"
            ? "Too many attempts. Please wait a minute."
            : state === "error"
              ? "We couldn't check this with Crisp right now. Please reload in a moment."
              : "Open this page from inside your Crisp inbox (TriageFox plugin)."}
        </p>
      )}
    </main>
  );
}
