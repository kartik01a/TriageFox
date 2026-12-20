import type { Metadata } from "next";
import { Guide } from "@/components/site/guide";
import {
  CHATWOOT_FAQ,
  GUIDE_FAQ,
  GUIDE_MAPPING,
  guideSetup,
} from "@/components/site/guide-content";

export const metadata: Metadata = {
  title: "Chatwoot to GitHub Issues: turn customer chats into GitHub issues",
  description:
    "Automatically create GitHub issues from Chatwoot conversations, with priority and type labels and steps to reproduce, in the repository you choose.",
  alternates: { canonical: "/integrations/chatwoot-to-github" },
};

export default function Page() {
  return (
    <Guide
      slug="chatwoot-to-github"
      source="Chatwoot"
      tool="GitHub"
      title="Chatwoot to GitHub Issues: turn customer chats into GitHub issues"
      description="Automatically create GitHub issues from Chatwoot conversations, with priority and type labels and steps to reproduce, in the repository you choose."
      mapping={GUIDE_MAPPING.GitHub}
      setup={guideSetup("Chatwoot", "GitHub")}
      faq={[...CHATWOOT_FAQ, ...GUIDE_FAQ.GitHub]}
    />
  );
}
