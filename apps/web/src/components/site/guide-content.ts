import type { GuideProps } from "./guide";

export type GuideTool = GuideProps["tool"];
export type GuideSource = GuideProps["source"];

/** How a ticket lands in each tool. The same whichever chat tool the conversation came from. */
export const GUIDE_MAPPING: Record<GuideTool, [string, string][]> = {
  Jira: [
    ["Title written by the AI (what is wrong)", "Summary"],
    [
      "Summary, steps to reproduce, expected and actual, environment",
      "Description (formatted for Jira)",
    ],
    [
      "Bug, UI/UX, feature, improvement, performance, infra, security, data",
      "The issue type you map for each category, plus a label",
    ],
    [
      "Priority 1–5 from a fixed rubric",
      "Your Jira priority (Highest to Lowest), set right after creation",
    ],
    ["A deadline the customer actually said (“by Friday”)", "Due date. No quote, no date"],
    ["Screenshots and files the customer sent", "Attachments (links for very large files)"],
    [
      "More detail later, or a second customer with the same bug",
      "A comment, and “Reported by N customers”",
    ],
  ],
  Trello: [
    ["Title written by the AI (what is wrong)", "Card name"],
    [
      "Summary, steps to reproduce, expected and actual, environment",
      "Card description (Markdown)",
    ],
    [
      "Bug, UI/UX, feature, improvement, performance, infra, security, data",
      "A coloured type label",
    ],
    [
      "Priority 1–5 from a fixed rubric",
      "A coloured priority label: P5 red, P4 orange, P3 yellow, P2 lime, P1 green",
    ],
    ["A deadline the customer actually said (“by Friday”)", "Due date. No quote, no date"],
    ["Screenshots and files the customer sent", "Card attachments (links for files over 10 MB)"],
    [
      "More detail later, or a second customer with the same bug",
      "A comment on the card, and “Reported by N customers”",
    ],
  ],
  Linear: [
    ["Title written by the AI (what is wrong)", "Issue title"],
    [
      "Summary, steps to reproduce, expected and actual, environment",
      "Issue description (Markdown)",
    ],
    [
      "Bug, UI/UX, feature, improvement, performance, infra, security, data",
      "One of your existing labels (Bug, Feature, Improvement… or your own choice)",
    ],
    [
      "Priority 1–5 from a fixed rubric",
      "Linear priority: P5 Urgent, P4 High, P3 Medium, P2 and P1 Low",
    ],
    ["A deadline the customer actually said (“by Friday”)", "Due date. No quote, no date"],
    ["Screenshots and files the customer sent", "A comment with the images shown inline"],
    [
      "More detail later, or a second customer with the same bug",
      "A comment on the issue, and “Reported by N customers”",
    ],
  ],
  GitHub: [
    ["Title written by the AI (what is wrong)", "Issue title"],
    [
      "Summary, steps to reproduce, expected and actual, environment",
      "Issue description (Markdown)",
    ],
    [
      "Bug, UI/UX, feature, improvement, performance, infra, security, data",
      "A type label (bug, enhancement… or your own names), created if missing",
    ],
    [
      "Priority 1–5 from a fixed rubric",
      "A coloured priority label: P5 Critical red, P4 High orange, P3 Medium yellow, P2 Low blue, P1 Lowest green",
    ],
    [
      "A deadline the customer actually said (“by Friday”)",
      "A line in the description (GitHub has no due date). No quote, no date",
    ],
    [
      "Screenshots and files the customer sent",
      "A note that the customer sent files, with a link to the conversation if you allow links (GitHub cannot attach files)",
    ],
    [
      "More detail later, or a second customer with the same bug",
      "A comment on the issue, and “Reported by N customers”",
    ],
  ],
};

/** The first setup step: connecting the chat tool. */
const SOURCE_STEP: Record<GuideSource, string> = {
  Crisp: "Install the TriageFox plugin on your Crisp website and link it to your workspace.",
  Chatwoot:
    "Connect Chatwoot with its address, your account number and an Administrator's access token. TriageFox adds the webhook itself, and you choose which inboxes it watches.",
};

/** The remaining setup steps: connecting the tool and switching on. */
const TOOL_STEPS: Record<GuideTool, string[]> = {
  Jira: [
    "Connect Jira Cloud (you approve access on Atlassian). TriageFox asks only for the permissions it needs to read projects and create and edit issues.",
    "Choose the Jira project. TriageFox checks it and tells you if an issue type has required custom fields it cannot fill.",
    "Map each ticket category to an issue type and each priority to your Jira priorities (suggestions are filled in).",
    "Try it on your last 10 chats without creating anything, then switch the automation on.",
  ],
  Trello: [
    "Connect Trello (you approve access on Trello).",
    "Choose the board and the list new cards should land in. TriageFox creates any missing labels itself.",
    "Choose whether tickets include a link to the conversation or the customer's name (both off by default).",
    "Try it on your last 10 chats without creating anything, then switch the automation on.",
  ],
  Linear: [
    "Connect Linear. A Linear workspace admin approves access; issues then show TriageFox as their creator.",
    "Choose the team, and optionally a project and the state new issues start in. By default they land in the team's Triage inbox when triage is on.",
    "Choose whether tickets include a link to the conversation or the customer's name (both off by default).",
    "Try it on your last 10 chats without creating anything, then switch the automation on.",
  ],
  GitHub: [
    "Connect GitHub: install the TriageFox app on your account or organisation, pick the repositories it may use, then sign in to GitHub so TriageFox knows the install is yours. Issues are created by “triagefox[bot]”.",
    "Choose the repository. For a public repository you confirm that the issues will be public, and TriageFox then always leaves out customer names, the conversation link and file links.",
    "Optionally rename the type labels (bug, enhancement…). Missing labels are created for you.",
    "Try it on your last 10 chats without creating anything, then switch the automation on.",
  ],
};

export function guideSetup(source: GuideSource, tool: GuideTool): string[] {
  return [SOURCE_STEP[source], ...TOOL_STEPS[tool]];
}

/** Questions about the tool. Chat-tool questions are added by each page. */
export const GUIDE_FAQ: Record<GuideTool, [string, string][]> = {
  Jira: [
    [
      "Does it work with team-managed and company-managed projects?",
      "Yes, for Jira Cloud. Priority and due date are set after the issue is created, so they work even when they are not on the create screen.",
    ],
    [
      "What if my project has required custom fields?",
      "Setup shows which fields block an issue type, so you can choose another type or make the field optional.",
    ],
    [
      "Can I review tickets before they are created?",
      "Yes. Tickets the AI is less sure about wait in a review queue, and you decide the threshold.",
    ],
    [
      "Does it overwrite what my team edits in Jira?",
      "No. It only adds comments and updates labels and priority. It rewrites the description footer only if nobody has edited the description since.",
    ],
  ],
  Trello: [
    [
      "Will it create lots of labels on my board?",
      "Only the two a card needs (its priority and its type), and only when first used. It reuses labels with the same name.",
    ],
    [
      "Can I send tickets to Trello and Jira at once?",
      "Yes. Each ticket goes to every tool you connect, and a failure in one never blocks the other.",
    ],
    [
      "What if someone moves or edits the card?",
      "Moving cards is fine. TriageFox adds comments and updates labels, and it never overwrites a description a person has edited.",
    ],
    [
      "What if a card is archived and the bug comes back?",
      "Another customer's report of an archived card's problem opens a new card that points to the old one.",
    ],
  ],
  Linear: [
    [
      "Why does connecting need a Linear admin?",
      "TriageFox installs as an app in your Linear workspace, so issues are created by “TriageFox” rather than by whoever connected it, and nothing breaks when that person leaves. Linear asks an admin to approve app installs.",
    ],
    [
      "What access does TriageFox get?",
      "Only reading, creating issues and adding comments. It can't delete anything, change workspace settings or create labels, so it uses the labels you already have.",
    ],
    [
      "Can I send tickets to Linear and Jira or Trello at once?",
      "Yes. Each ticket goes to every tool you connect, and a failure in one never blocks the others.",
    ],
    [
      "What if someone edits the issue or closes it?",
      "TriageFox adds comments and never overwrites a description a person has edited. If another customer reports a problem from a completed issue, a new issue is opened that points to the old one.",
    ],
  ],
  GitHub: [
    [
      "What access does TriageFox get?",
      "Read and write access to issues, and read access to basic repository details, only in the repositories you pick when installing. No code, no pull requests, no settings. You can change the repositories or uninstall it in GitHub at any time.",
    ],
    [
      "Can I use a public repository?",
      "Yes, after confirming that the issues will be public. In a public repository TriageFox never includes the customer's name, the conversation link or links to their files, whatever your other settings say. Read each issue as something anyone can see.",
    ],
    [
      "Why are screenshots not attached to the issue?",
      "GitHub has no way for apps to attach files to an issue. The issue says how many files the customer sent, and in a private repository links to the conversation if you allow links.",
    ],
    [
      "What if someone edits, closes or moves the issue?",
      "TriageFox adds comments and never overwrites a description a person has edited. A moved issue is followed to its new repository. If another customer reports a problem from a closed issue, a new issue is opened that points to the old one.",
    ],
  ],
};

/** Chatwoot questions shown on every Chatwoot guide. */
export const CHATWOOT_FAQ: [string, string][] = [
  [
    "Which Chatwoot versions work?",
    "Chatwoot Cloud and self-hosted Chatwoot 4.11 or newer (the version that signs its webhooks). A self-hosted Chatwoot must be reachable from the internet over https, or you can self-host TriageFox next to it.",
  ],
  [
    "Does Chatwoot Cloud's free plan work?",
    "No. Chatwoot Cloud gives API access tokens only on its paid plans, and TriageFox needs one. Self-hosted Chatwoot has tokens on every install.",
  ],
  [
    "Whose access token should I use?",
    "Any Administrator's works. A dedicated “TriageFox” user is best, so nothing breaks when a teammate leaves. The token is encrypted, and only the background worker can read it.",
  ],
];
