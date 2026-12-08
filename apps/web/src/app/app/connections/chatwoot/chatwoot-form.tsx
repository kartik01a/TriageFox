"use client";

import { useRouter } from "next/navigation";
import { type FormEvent, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input, Label } from "@/components/ui/input";

export function ChatwootForm({
  reconnect,
  selfhost,
}: {
  reconnect: { id: string; baseUrl: string; accountId: string } | null;
  selfhost: boolean;
}) {
  const router = useRouter();
  const [baseUrl, setBaseUrl] = useState(reconnect?.baseUrl ?? "");
  const [accountId, setAccountId] = useState(reconnect?.accountId ?? "");
  const [accessToken, setAccessToken] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const res = await fetch("/api/connections/chatwoot", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          baseUrl,
          accountId,
          accessToken,
          ...(reconnect ? { reconnectId: reconnect.id } : {}),
        }),
      });
      const data = (await res.json()) as { ok: boolean; connectionId?: string; error?: string };
      if (!data.ok || !data.connectionId) {
        setError(data.error ?? "Could not connect Chatwoot. Please try again.");
        setBusy(false);
        return;
      }
      setAccessToken("");
      router.push(`/app/connections/${data.connectionId}?connected=chatwoot`);
    } catch {
      setError("Network error. Please try again.");
      setBusy(false);
    }
  }

  return (
    <form method="post" onSubmit={submit} className="space-y-4">
      <div>
        <Label htmlFor="cw-url">Chatwoot address</Label>
        <Input
          id="cw-url"
          name="baseUrl"
          type="url"
          inputMode="url"
          required
          value={baseUrl}
          readOnly={!!reconnect}
          onChange={(e) => setBaseUrl(e.target.value)}
          placeholder="https://chat.example.com"
        />
        <p className="mt-1 text-xs text-muted-foreground">
          {selfhost
            ? "Your Chatwoot's address. A Chatwoot on your own network needs CHATWOOT_ALLOW_PRIVATE=true on this server."
            : "The address you open Chatwoot at. Chatwoot Cloud is https://app.chatwoot.com. A self-hosted Chatwoot must be reachable from the internet over https."}
        </p>
      </div>
      <div>
        <Label htmlFor="cw-account">Account number</Label>
        <Input
          id="cw-account"
          name="accountId"
          inputMode="numeric"
          pattern="[0-9]+"
          required
          value={accountId}
          readOnly={!!reconnect}
          onChange={(e) => setAccountId(e.target.value.trim())}
          placeholder="123"
        />
      </div>
      <div>
        <Label htmlFor="cw-token">Access token</Label>
        <Input
          id="cw-token"
          name="accessToken"
          type="password"
          autoComplete="off"
          required
          value={accessToken}
          onChange={(e) => setAccessToken(e.target.value.trim())}
        />
      </div>
      {error && (
        <p className="text-sm text-danger" role="alert">
          {error}
        </p>
      )}
      <Button type="submit" disabled={busy}>
        {busy ? "Checking with Chatwoot…" : reconnect ? "Reconnect" : "Connect Chatwoot"}
      </Button>
    </form>
  );
}
