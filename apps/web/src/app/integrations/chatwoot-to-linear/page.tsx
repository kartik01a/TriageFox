import type { Metadata } from "next";
import { Guide } from "@/components/site/guide";
import {
  CHATWOOT_FAQ,
  GUIDE_FAQ,
  GUIDE_MAPPING,
  guideSetup,
} from "@/components/site/guide-content";

export const metadata: Metadata = {
  title: "Chatwoot to Linear: turn customer chats into Linear issues",
  description:
    "Automatically create Linear issues from Chatwoot conversations, with priority, steps to reproduce and screenshots, straight into your team's Triage inbox.",
  alternates: { canonical: "/integrations/chatwoot-to-linear" },
};

export default function Page() {
  return (
    <Guide
      slug="chatwoot-to-linear"
      source="Chatwoot"
      tool="Linear"
      title="Chatwoot to Linear: turn customer chats into Linear issues"
      description="Automatically create Linear issues from Chatwoot conversations, with priority, steps to reproduce and screenshots, straight into your team's Triage inbox."
      mapping={GUIDE_MAPPING.Linear}
      setup={guideSetup("Chatwoot", "Linear")}
      faq={[...CHATWOOT_FAQ, ...GUIDE_FAQ.Linear]}
    />
  );
}
