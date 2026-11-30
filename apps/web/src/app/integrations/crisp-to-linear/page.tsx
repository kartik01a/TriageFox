import type { Metadata } from "next";
import { Guide } from "@/components/site/guide";

export const metadata: Metadata = {
  title: "Crisp to Linear: turn customer chats into Linear issues",
  description:
    "Automatically create Linear issues from Crisp conversations, with priority, steps to reproduce and screenshots, straight into your team's Triage inbox.",
  alternates: { canonical: "/integrations/crisp-to-linear" },
};

export default function Page() {
  return (
    <Guide
      slug="crisp-to-linear"
      tool="Linear"
      title="Crisp to Linear: turn customer chats into Linear issues"
      description="Automatically create Linear issues from Crisp conversations, with priority, steps to reproduce and screenshots, straight into your team's Triage inbox."
      mapping={[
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
      ]}
      setup={[
        "Install the TriageFox plugin on your Crisp website and link it to your workspace.",
        "Connect Linear. A Linear workspace admin approves access; issues then show TriageFox as their creator.",
        "Choose the team, and optionally a project and the state new issues start in. By default they land in the team's Triage inbox when triage is on.",
        "Choose whether tickets include a link to the conversation or the customer's name (both off by default).",
        "Try it on your last 10 chats without creating anything, then switch the automation on.",
      ]}
      faq={[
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
      ]}
    />
  );
}
