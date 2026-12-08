import type { Metadata } from "next";
import { Guide } from "@/components/site/guide";
import {
  CHATWOOT_FAQ,
  GUIDE_FAQ,
  GUIDE_MAPPING,
  guideSetup,
} from "@/components/site/guide-content";

export const metadata: Metadata = {
  title: "Chatwoot to Jira: turn customer chats into Jira issues",
  description:
    "Automatically create Jira issues from Chatwoot conversations, with priority, steps to reproduce and screenshots.",
  alternates: { canonical: "/integrations/chatwoot-to-jira" },
};

export default function Page() {
  return (
    <Guide
      slug="chatwoot-to-jira"
      source="Chatwoot"
      tool="Jira"
      title="Chatwoot to Jira: turn customer chats into Jira issues"
      description="Automatically create Jira issues from Chatwoot conversations, with priority, steps to reproduce and screenshots attached."
      mapping={GUIDE_MAPPING.Jira}
      setup={guideSetup("Chatwoot", "Jira")}
      faq={[...CHATWOOT_FAQ, ...GUIDE_FAQ.Jira]}
    />
  );
}
