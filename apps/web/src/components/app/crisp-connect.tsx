"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";

type Claim = {
  ok: boolean;
  status?: "linked" | "waiting" | "expired" | "none";
  connectionId?: string;
  error?: string;
};

async function post<T>(url: string): Promise<T & { ok: boolean; error?: string }> {
  try {
    const res = await fetch(url, { method: "POST" });
    return (await res.json()) as T & { ok: boolean; error?: string };
  } catch {
    return { ok: false, error: "Network error. Please try again." } as T & {
      ok: boolean;
      error?: string;
    };
  }
}

/**
 * Connect Crisp at plugin install (ADR 0019): show a one-time code, the owner pastes it into our
 * settings page inside Crisp, and this panel notices by itself and moves on.
 */
export function CrispConnect({ cta = "Connect Crisp" }: { cta?: string }) {
  const router = useRouter();
  const [code, setCode] = useState<{ code: string; expiresAt: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function getCode() {
    setBusy(true);
    setError(null);
    const r = await post<{ code: string; expiresAt: string }>("/api/connections/crisp/code");
    setBusy(false);
    if (!r.ok) return setError(r.error ?? "Could not create a code. Please try again.");
    setCode({ code: r.code, expiresAt: r.expiresAt });
  }

  useEffect(() => {
    if (!code) return;
    let stopped = false;
    const tick = async () => {
      if (stopped) return;
      if (Date.parse(code.expiresAt) < Date.now()) {
        setCode(null);
        setError("That code expired. Get a new one.");
        return;
      }
      const r = await post<Claim>("/api/connections/crisp/claim");
      if (stopped) return;
      if (r.ok && r.status === "linked" && r.connectionId) {
        router.push(`/app/connections/${r.connectionId}?connected=crisp`);
        return;
      }
      if (r.ok && (r.status === "expired" || r.status === "none")) {
        setCode(null);
        setError("That code is no longer valid. Get a new one.");
        return;
      }
      timer = setTimeout(tick, 4000);
    };
    let timer = setTimeout(tick, 2000);
    return () => {
      stopped = true;
      clearTimeout(timer);
    };
  }, [code, router]);

  async function copy() {
    if (!code) return;
    await navigator.clipboard.writeText(code.code).catch(() => undefined);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  }

  if (!code)
    return (
      <div className="space-y-2">
        <Button size="sm" onClick={getCode} disabled={busy}>
          {busy ? "One moment…" : cta}
        </Button>
        {error && (
          <p className="text-sm text-danger" role="alert">
            {error}
          </p>
        )}
      </div>
    );

  return (
    <div className="space-y-4 rounded-lg border border-input p-4 text-sm">
      <div className="flex flex-wrap items-center gap-3">
        <code
          className="rounded-md bg-muted px-3 py-2 font-mono text-lg font-semibold tracking-wider"
          data-testid="crisp-link-code"
        >
          {code.code}
        </code>
        <Button size="sm" variant="outline" onClick={copy}>
          {copied ? "Copied" : "Copy"}
        </Button>
      </div>
      <ol className="list-decimal space-y-2 pl-5 text-muted-foreground">
        <li>
          In Crisp, open <strong>Plugins</strong>, find <strong>TriageFox</strong> and choose{" "}
          <strong>Install</strong>.
        </li>
        <li>
          Crisp then shows the TriageFox settings. Paste this code under{" "}
          <strong>Connection code</strong> and choose <strong>Connect</strong>. Already installed?
          Open the TriageFox plugin's settings in Crisp and paste it there.
        </li>
        <li>Keep this page open. It moves on by itself once Crisp has the code.</li>
      </ol>
      <p className="flex items-center gap-2 text-muted-foreground" role="status">
        <span aria-hidden className="inline-block size-2 animate-pulse rounded-full bg-primary" />
        Waiting for Crisp… The code works once and expires in 30 minutes.
      </p>
    </div>
  );
}
