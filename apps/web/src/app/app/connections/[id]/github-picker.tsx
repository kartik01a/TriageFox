"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { api } from "./api";

type Repo = {
  owner: string;
  name: string;
  fullName: string;
  private: boolean;
  hasIssues: boolean;
  archived: boolean;
};

/**
 * Picks the repository for new issues. A public repository needs an explicit confirmation, because
 * anyone can read its issues; TriageFox then leaves out names, the chat link and file links (ADR 0020).
 */
export function GitHubPicker({
  id,
  current,
  manageUrl,
}: {
  id: string;
  current?: { fullName?: string; publicConfirmed?: boolean };
  /** GitHub's page to add more repositories to the installation. */
  manageUrl: string | null;
}) {
  const router = useRouter();
  const [repos, setRepos] = useState<Repo[] | null>(null);
  const [fullName, setFullName] = useState(current?.fullName ?? "");
  const [confirmed, setConfirmed] = useState(!!current?.publicConfirmed);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    api<{ repos: Repo[] }>(`/api/connections/${id}/targets?kind=repos`).then((r) => {
      if (r.ok) setRepos(r.repos);
      else setError(r.error ?? "Could not load your repositories.");
    });
  }, [id]);

  const repo = repos?.find((r) => r.fullName === fullName);
  const usable = (r: Repo) => !r.archived && r.hasIssues;

  async function save() {
    setBusy(true);
    setError(null);
    setSaved(false);
    const r = await api(`/api/connections/${id}/targets`, {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ fullName, publicConfirmed: confirmed }),
    });
    setBusy(false);
    if (r.ok) {
      setSaved(true);
      router.refresh();
    } else setError(r.error ?? "Could not save.");
  }

  return (
    <div className="space-y-4">
      <div className="max-w-md">
        <Label htmlFor="repo">Repository</Label>
        <Select
          id="repo"
          value={fullName}
          disabled={!repos}
          onChange={(e) => {
            setFullName(e.target.value);
            setConfirmed(false);
            setSaved(false);
          }}
        >
          <option value="">{repos ? "Choose a repository…" : "Loading repositories…"}</option>
          {repos?.map((r) => (
            <option key={r.fullName} value={r.fullName} disabled={!usable(r)}>
              {r.fullName}
              {r.private ? "" : " (public)"}
              {r.archived ? " (archived)" : !r.hasIssues ? " (issues turned off)" : ""}
            </option>
          ))}
        </Select>
      </div>
      {repos && repos.length === 0 && (
        <p className="text-sm text-muted-foreground">
          The TriageFox app can't reach any repository yet.
        </p>
      )}
      {manageUrl && (
        <p className="text-sm text-muted-foreground">
          Missing a repository?{" "}
          <a href={manageUrl} className="font-medium text-primary hover:underline">
            Add it to the TriageFox app on GitHub
          </a>
          , then reload this page.
        </p>
      )}
      {repo && !repo.private && (
        <div className="space-y-2 rounded-lg border border-p4/40 bg-p4/10 p-4 text-sm">
          <p className="font-medium">This repository is public.</p>
          <p>
            Anyone on the internet can read its issues, and each issue is written from a private
            customer chat. In a public repository TriageFox never includes the customer's name, the
            link to the conversation or links to their files, whatever your automation settings say.
          </p>
          <label className="flex items-start gap-2">
            <input
              type="checkbox"
              className="mt-0.5"
              checked={confirmed}
              onChange={(e) => {
                setConfirmed(e.target.checked);
                setSaved(false);
              }}
            />
            <span>I understand these issues will be public.</span>
          </label>
        </div>
      )}
      {error && (
        <p className="text-sm text-danger" role="alert">
          {error}
        </p>
      )}
      {saved && (
        <p className="text-sm text-success" role="status">
          Saved. New issues will be created here.
        </p>
      )}
      <Button
        onClick={save}
        disabled={busy || !repo || !usable(repo) || (!repo.private && !confirmed)}
      >
        {busy ? "Saving…" : "Save target"}
      </Button>
    </div>
  );
}
