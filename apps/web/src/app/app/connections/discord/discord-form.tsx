"use client";

import { useRouter } from "next/navigation";
import { type FormEvent, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input, Label } from "@/components/ui/input";

export function DiscordForm() {
  const router = useRouter();
  const [webhookUrl, setWebhookUrl] = useState("");
  const [channelType, setChannelType] = useState<"forum" | "text">("forum");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const res = await fetch("/api/connections/discord", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ webhookUrl, channelType }),
      });
      const data = (await res.json()) as { ok: boolean; connectionId?: string; error?: string };
      if (!data.ok || !data.connectionId) {
        setError(data.error ?? "Could not connect Discord. Please try again.");
        setBusy(false);
        return;
      }
      setWebhookUrl("");
      router.push(`/app/connections/${data.connectionId}?connected=discord`);
    } catch {
      setError("Network error. Please try again.");
      setBusy(false);
    }
  }

  return (
    <form method="post" onSubmit={submit} className="space-y-4">
      <fieldset>
        <legend className="mb-2 text-sm font-medium">Channel type</legend>
        <div className="space-y-2 text-sm">
          <label className="flex items-start gap-2">
            <input
              type="radio"
              name="channelType"
              className="mt-0.5"
              checked={channelType === "forum"}
              onChange={() => setChannelType("forum")}
            />
            <span>
              <strong>Forum channel</strong> (recommended): one post per ticket
            </span>
          </label>
          <label className="flex items-start gap-2">
            <input
              type="radio"
              name="channelType"
              className="mt-0.5"
              checked={channelType === "text"}
              onChange={() => setChannelType("text")}
            />
            <span>
              <strong>Text channel</strong>: one message per ticket; follow-ups are new messages
              that link to it
            </span>
          </label>
        </div>
      </fieldset>
      <div>
        <Label htmlFor="dc-url">Webhook URL</Label>
        <Input
          id="dc-url"
          name="webhookUrl"
          type="password"
          autoComplete="off"
          required
          value={webhookUrl}
          onChange={(e) => setWebhookUrl(e.target.value.trim())}
          placeholder="https://discord.com/api/webhooks/…"
        />
      </div>
      {error && (
        <p className="text-sm text-danger" role="alert">
          {error}
        </p>
      )}
      <Button type="submit" disabled={busy}>
        {busy ? "Sending a test message…" : "Connect Discord"}
      </Button>
    </form>
  );
}
