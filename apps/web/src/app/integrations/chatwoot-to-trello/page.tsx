import type { Metadata } from "next";
import { Guide } from "@/components/site/guide";
import {
  CHATWOOT_FAQ,
  GUIDE_FAQ,
  GUIDE_MAPPING,
  guideSetup,
} from "@/components/site/guide-content";

export const metadata: Metadata = {
  title: "Chatwoot to Trello: turn customer chats into Trello cards",
  description:
    "Automatically create Trello cards from Chatwoot conversations, with priority labels, steps to reproduce and screenshots.",
  alternates: { canonical: "/integrations/chatwoot-to-trello" },
};

export default function Page() {
  return (
    <Guide
      slug="chatwoot-to-trello"
      source="Chatwoot"
      tool="Trello"
      title="Chatwoot to Trello: turn customer chats into Trello cards"
      description="Automatically create Trello cards from Chatwoot conversations, with priority labels, steps to reproduce and screenshots attached."
      mapping={GUIDE_MAPPING.Trello}
      setup={guideSetup("Chatwoot", "Trello")}
      faq={[...CHATWOOT_FAQ, ...GUIDE_FAQ.Trello]}
    />
  );
}
