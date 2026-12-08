import type { Metadata } from "next";
import { Guide } from "@/components/site/guide";
import { GUIDE_FAQ, GUIDE_MAPPING, guideSetup } from "@/components/site/guide-content";

export const metadata: Metadata = {
  title: "Crisp to Trello: turn customer chats into Trello cards",
  description:
    "Automatically create Trello cards from Crisp conversations, with priority labels, steps to reproduce and screenshots.",
  alternates: { canonical: "/integrations/crisp-to-trello" },
};

export default function Page() {
  return (
    <Guide
      slug="crisp-to-trello"
      source="Crisp"
      tool="Trello"
      title="Crisp to Trello: turn customer chats into Trello cards"
      description="Automatically create Trello cards from Crisp conversations, with priority labels, steps to reproduce and screenshots attached."
      mapping={GUIDE_MAPPING.Trello}
      setup={guideSetup("Crisp", "Trello")}
      faq={GUIDE_FAQ.Trello}
    />
  );
}
