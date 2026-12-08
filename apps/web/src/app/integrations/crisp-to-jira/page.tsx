import type { Metadata } from "next";
import { Guide } from "@/components/site/guide";
import { GUIDE_FAQ, GUIDE_MAPPING, guideSetup } from "@/components/site/guide-content";

export const metadata: Metadata = {
  title: "Crisp to Jira: turn customer chats into Jira issues",
  description:
    "Automatically create Jira issues from Crisp conversations, with priority, steps to reproduce and screenshots.",
  alternates: { canonical: "/integrations/crisp-to-jira" },
};

export default function Page() {
  return (
    <Guide
      slug="crisp-to-jira"
      source="Crisp"
      tool="Jira"
      title="Crisp to Jira: turn customer chats into Jira issues"
      description="Automatically create Jira issues from Crisp conversations, with priority, steps to reproduce and screenshots attached."
      mapping={GUIDE_MAPPING.Jira}
      setup={guideSetup("Crisp", "Jira")}
      faq={GUIDE_FAQ.Jira}
    />
  );
}
