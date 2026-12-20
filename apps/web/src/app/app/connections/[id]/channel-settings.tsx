"use client";

import { PRIORITY_NAMES, type Priority } from "@triagefox/shared";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { api } from "./api";

type Channel = { id: string; name: string; isPrivate: boolean; isMember: boolean };

const LEVELS = [1, 2, 3, 4, 5] as const;

/**
 * Slack and Discord (ADR 0020): which channel (Slack only; a Discord webhook belongs to one channel),
 * the lowest priority the channel hears about, and a test message.
 */
export function ChannelSettings({
  id,
  provider,
  current,
}: {
  id: string;
  provider: "slack" | "discord";
  current?: { channelId?: string; minPriority?: number };
}) {
  const router = useRouter();
  const slack = provider === "slack";
  const [channels, setChannels] = useState<Channel[] | null>(null);
  const [channelId, setChannelId] = useState(current?.channelId ?? "");
  const [minPriority, setMinPriority] = useState(current?.minPriority ?? 1);
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const saved = !!current && (!slack || !!current.channelId);

  useEffect(() => {
    if (!slack) return;
    api<{ channels: Channel[] }>(`/api/connections/${id}/targets?kind=channels`).then((r) => {
      if (r.ok) setChannels(r.channels);
      else setError(r.error ?? "Could not load your Slack channels.");
    });
  }, [id, slack]);

  const channel = channels?.find((c) => c.id === channelId);

  async function save() {
    setBusy(true);
    setError(null);
    setNote(null);
    const r = await api(`/api/connections/${id}/targets`, {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(slack ? { channelId, minPriority } : { minPriority }),
    });
    setBusy(false);
    if (r.ok) {
      setNote("Saved.");
      router.refresh();
    } else setError(r.error ?? "Could not save.");
  }

  async function test() {
    setBusy(true);
    setError(null);
    setNote(null);
    const r = await api(`/api/connections/${id}/test`, { method: "POST" });
    setBusy(false);
    if (r.ok) setNote(`Test message sent. Check the ${slack ? "Slack" : "Discord"} channel.`);
    else setError(r.error ?? "The test message could not be sent.");
  }

  return (
    <div className="space-y-4">
      {slack && (
        <div className="max-w-md">
          <Label htmlFor="channel">Channel</Label>
          <Select
            id="channel"
            value={channelId}
            disabled={!channels}
            onChange={(e) => {
              setChannelId(e.target.value);
              setNote(null);
            }}
          >
            <option value="">{channels ? "Choose a channel…" : "Loading channels…"}</option>
            {channels?.map((c) => (
              <option key={c.id} value={c.id}>
                {c.isPrivate ? "🔒 " : "#"}
                {c.name}
              </option>
            ))}
          </Select>
          <p className="mt-1 text-xs text-muted-foreground">
            Private channels show up once you invite the bot: type{" "}
            <code className="rounded bg-muted px-1">/invite @TriageFox</code> in the channel, then
            reload this page. TriageFox joins a public channel by itself when you save.
          </p>
          {channel && !channel.isPrivate && !channel.isMember && (
            <p className="mt-1 text-xs text-muted-foreground">
              TriageFox will join #{channel.name}.
            </p>
          )}
        </div>
      )}
      <div className="max-w-md">
        <Label htmlFor="min-priority">Post tickets of priority</Label>
        <Select
          id="min-priority"
          value={String(minPriority)}
          onChange={(e) => {
            setMinPriority(Number(e.target.value));
            setNote(null);
          }}
        >
          {LEVELS.map((p) => (
            <option key={p} value={p}>
              {p === 1
                ? "Every ticket"
                : p === 5
                  ? `P5 ${PRIORITY_NAMES[5]} only`
                  : `P${p} ${PRIORITY_NAMES[p as Priority]} and above`}
            </option>
          ))}
        </Select>
        <p className="mt-1 text-xs text-muted-foreground">
          Raise this if the channel should only hear about urgent problems, for example when you
          also send every ticket to Jira or Trello. Follow-ups always go where the ticket went.
        </p>
      </div>
      {error && (
        <p className="text-sm text-danger" role="alert">
          {error}
        </p>
      )}
      {note && (
        <p className="text-sm text-success" role="status">
          {note}
        </p>
      )}
      <div className="flex flex-wrap gap-2">
        <Button onClick={save} disabled={busy || (slack && !channelId)}>
          {busy ? "Saving…" : "Save"}
        </Button>
        <Button variant="outline" onClick={test} disabled={busy || !saved}>
          Send test message
        </Button>
      </div>
    </div>
  );
}
