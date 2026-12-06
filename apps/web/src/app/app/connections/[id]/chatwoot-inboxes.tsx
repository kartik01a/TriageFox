"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { api } from "./api";

type Inbox = { id: number; name: string; channelType: string };

/** "Channel::WebWidget" → "Web widget". */
const channelLabel = (t: string) =>
  t
    .replace(/^Channel::/, "")
    .replace(/([a-z])([A-Z])/g, "$1 $2")
    .replace(/^./, (c) => c.toUpperCase())
    .replace(/ (\w)/g, (_m, c: string) => ` ${c.toLowerCase()}`);

export function ChatwootInboxes({ id }: { id: string }) {
  const router = useRouter();
  const [inboxes, setInboxes] = useState<Inbox[] | null>(null);
  const [all, setAll] = useState(true);
  const [picked, setPicked] = useState<Set<number>>(new Set());
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    api<{ inboxes: Inbox[]; selected: number[] | null }>(`/api/connections/${id}/inboxes`).then(
      (r) => {
        if (!r.ok) return setError(r.error ?? "Could not load your Chatwoot inboxes.");
        setInboxes(r.inboxes);
        setAll(r.selected === null);
        setPicked(new Set(r.selected ?? r.inboxes.map((i) => i.id)));
      },
    );
  }, [id]);

  function toggle(inbox: number) {
    setSaved(false);
    setPicked((prev) => {
      const next = new Set(prev);
      if (next.has(inbox)) next.delete(inbox);
      else next.add(inbox);
      return next;
    });
  }

  async function save() {
    setBusy(true);
    setError(null);
    setSaved(false);
    const r = await api(`/api/connections/${id}/inboxes`, {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ inboxIds: all ? null : [...picked] }),
    });
    setBusy(false);
    if (!r.ok) return setError(r.error ?? "Could not save.");
    setSaved(true);
    router.refresh();
  }

  if (error && !inboxes)
    return (
      <p className="text-sm text-danger" role="alert">
        {error}
      </p>
    );
  if (!inboxes) return <p className="text-sm text-muted-foreground">Loading inboxes…</p>;

  return (
    <form
      method="post"
      className="space-y-4"
      onSubmit={(e) => {
        e.preventDefault();
        void save();
      }}
    >
      <fieldset className="space-y-2 text-sm">
        <legend className="sr-only">Which inboxes to watch</legend>
        <label className="flex items-center gap-2">
          <input
            type="radio"
            name="scope"
            checked={all}
            onChange={() => {
              setAll(true);
              setSaved(false);
            }}
          />
          All inboxes, including ones added later
        </label>
        <label className="flex items-center gap-2">
          <input
            type="radio"
            name="scope"
            checked={!all}
            onChange={() => {
              setAll(false);
              setSaved(false);
            }}
          />
          Only the inboxes I choose
        </label>
      </fieldset>
      {!all && (
        <ul className="space-y-2 rounded-lg border border-input p-3 text-sm">
          {inboxes.length === 0 && (
            <li className="text-muted-foreground">This account has no inboxes yet.</li>
          )}
          {inboxes.map((i) => (
            <li key={i.id}>
              <label className="flex items-center gap-2">
                <input type="checkbox" checked={picked.has(i.id)} onChange={() => toggle(i.id)} />
                <span>{i.name}</span>
                {i.channelType && (
                  <span className="text-muted-foreground">· {channelLabel(i.channelType)}</span>
                )}
              </label>
            </li>
          ))}
        </ul>
      )}
      {error && (
        <p className="text-sm text-danger" role="alert">
          {error}
        </p>
      )}
      <div className="flex items-center gap-3">
        <Button type="submit" size="sm" disabled={busy || (!all && picked.size === 0)}>
          {busy ? "Saving…" : "Save"}
        </Button>
        {saved && (
          <span className="text-sm text-success" role="status">
            Saved.
          </span>
        )}
      </div>
    </form>
  );
}
