import type { Metadata } from "next";
import { Guide } from "@/components/site/guide";
import { GUIDE_FAQ, GUIDE_MAPPING, guideSetup } from "@/components/site/guide-content";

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
      source="Crisp"
      tool="Linear"
      title="Crisp to Linear: turn customer chats into Linear issues"
      description="Automatically create Linear issues from Crisp conversations, with priority, steps to reproduce and screenshots, straight into your team's Triage inbox."
      mapping={GUIDE_MAPPING.Linear}
      setup={guideSetup("Crisp", "Linear")}
      faq={GUIDE_FAQ.Linear}
    />
  );
}
