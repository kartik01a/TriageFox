import type { Metadata } from "next";
import { Guide } from "@/components/site/guide";
import {
  CHATWOOT_FAQ,
  GUIDE_FAQ,
  GUIDE_MAPPING,
  guideSetup,
} from "@/components/site/guide-content";

export const metadata: Metadata = {
  title: "Chatwoot to Discord: post customer bug reports in a Discord channel",
  description:
    "Turn Chatwoot conversations into tickets posted in a Discord forum or text channel, with priority, steps to reproduce and screenshots.",
  alternates: { canonical: "/integrations/chatwoot-to-discord" },
};

export default function Page() {
  return (
    <Guide
      slug="chatwoot-to-discord"
      source="Chatwoot"
      tool="Discord"
      title="Chatwoot to Discord: post customer bug reports in a Discord channel"
      description="Turn Chatwoot conversations into tickets posted in a Discord forum or text channel, with priority, steps to reproduce and screenshots."
      mapping={GUIDE_MAPPING.Discord}
      setup={guideSetup("Chatwoot", "Discord")}
      faq={[...CHATWOOT_FAQ, ...GUIDE_FAQ.Discord]}
    />
  );
}
