import type { Metadata } from "next";
import Link from "next/link";
import { ProsePage } from "@/components/site/prose";

export const metadata: Metadata = {
  title: "Integrations",
  description:
    "TriageFox connects Crisp and Chatwoot to Jira Cloud, Trello, Linear, GitHub Issues, Slack and Discord, with more on the way.",
  alternates: { canonical: "/integrations" },
};

const TOOLS = [
  { name: "Jira Cloud", slug: "jira", short: "Jira" },
  { name: "Trello", slug: "trello", short: "Trello" },
  { name: "Linear", slug: "linear", short: "Linear" },
  { name: "GitHub Issues", slug: "github", short: "GitHub" },
  { name: "Slack", slug: "slack", short: "Slack" },
  { name: "Discord", slug: "discord", short: "Discord" },
];

export default async function IntegrationsPage() {
  return (
    <ProsePage title="Integrations" intro="Where your customers chat, and where your team works.">
      <h2>Where your customers chat</h2>
      <ul>
        <li>
          <strong>Crisp</strong>: install the TriageFox plugin on your Crisp website.
        </li>
        <li>
          <strong>Chatwoot</strong> (Cloud on a paid plan, or self-hosted 4.11 or newer): connect
          with an Administrator's access token.
        </li>
      </ul>
      <h2>Where your team works</h2>
      <ul>
        {TOOLS.map((t) => (
          <li key={t.slug}>
            <strong>{t.name}</strong>:{" "}
            <Link href={`/integrations/crisp-to-${t.slug}`}>Crisp to {t.short}</Link> or{" "}
            <Link href={`/integrations/chatwoot-to-${t.slug}`}>Chatwoot to {t.short}</Link> guide
          </li>
        ))}
      </ul>
      <p>A workspace reads one chat tool, and every ticket goes to all the tools you connect.</p>
      <h2>On the roadmap</h2>
      <p>
        tawk.to and more, one at a time. The code is open source, so connectors are easy to
        contribute.
      </p>
      <p>
        <Link href="/signup">Start free trial</Link>
      </p>
    </ProsePage>
  );
}
