# 0019 — Crisp: link a website at install with a one-time code

- **Status:** Accepted
- **Date:** 2026-12-07
- **Replaces:** the "Continue in TriageFox" link flow in [integrations/crisp.md](../integrations/crisp.md) (Phase 2)

## Context
Crisp's reviewers rejected the plugin twice for the link flow:
1. *Continue in TriageFox* opened a new tab from our page inside Crisp. Crisp's iframe is sandboxed, and a tab opened from it inherits the sandbox. Chrome and Opera then refuse any page that sends `Cross-Origin-Opener-Policy: same-origin` (ours do) with `ERR_BLOCKED_BY_RESPONSE`. Even without that header, a sandboxed tab has no cookies and sends `Origin: null`, so signing in and confirming could not work. No popup or new-tab flow from inside Crisp is reliable.
2. The reviewer expects linking to happen during installation, not through a button the owner has to find later.

Crisp's API shows that `/crisp/link` is our plugin's **settings form URL**, which Crisp opens when the plugin is installed.

## Decision
- In TriageFox, **Connect Crisp** (Connections page, setup step 1) shows a one-time code `TF-XXXX-XXXX`. It works once, expires after 30 minutes, and is shown once. Only its hash is stored (`crisp_link_codes`, row-level security). A new code replaces an unused earlier one.
- Our settings page inside Crisp has a **Connection code** box. It posts in the same frame to `/crisp/link/connect`. The worker (`crisp.linkWithCode`) checks Crisp's per-website token, finds the code's workspace through a narrow `SECURITY DEFINER` lookup, claims the code, and links the website. The page answers in place ("Connected", or why not). The TriageFox page polls and moves on by itself.
- The page never opens a tab or window. `/crisp/link/connect` has no same-origin check because it acts for no session: Crisp's token proves the website, and the code proves the workspace (only its owner or admin has seen it). It is rate limited per IP and per website.
- A reinstall on a website the workspace already had reactivates that connection, keeping its automation. A website linked to another workspace is refused, and the code stays usable.

## Alternatives considered
- **Code in a Crisp settings schema** (Crisp's own form, found by polling "List Connect Websites Since"): Crisp refuses settings until a schema is published, and a custom settings page likely replaces the schema form anyway.
- **Keep the new-tab flow and drop COOP on those pages:** the sandboxed tab still has no cookies, so sign-in fails.
- **Start from TriageFox and match the next install:** no reliable way to tell which install belongs to which workspace.

## Consequences
- Nothing to configure in the Crisp Marketplace beyond the existing settings form and widget URL.
- `crisp_link_tickets` and `/api/crisp/link-ticket` are retired. The table is kept, unused, rather than dropped.
- The e2e live test frames our page in a sandboxed iframe on a stand-in `app.crisp.chat`, the same conditions as Crisp's reviewers.
