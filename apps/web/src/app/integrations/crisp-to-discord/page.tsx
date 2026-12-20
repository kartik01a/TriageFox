import type { Metadata } from "next";
import { Guide } from "@/components/site/guide";
import { GUIDE_FAQ, GUIDE_MAPPING, guideSetup } from "@/components/site/guide-content";

export const metadata: Metadata = {
  title: "Crisp to Discord: post customer bug reports in a Discord channel",
  description:
    "Turn Crisp conversations into tickets posted in a Discord forum or text channel, with priority, steps to reproduce and screenshots.",
  alternates: { canonical: "/integrations/crisp-to-discord" },
};

export default function Page() {
  return (
    <Guide
      slug="crisp-to-discord"
      source="Crisp"
      tool="Discord"
      title="Crisp to Discord: post customer bug reports in a Discord channel"
      description="Turn Crisp conversations into tickets posted in a Discord forum or text channel, with priority, steps to reproduce and screenshots."
      mapping={GUIDE_MAPPING.Discord}
      setup={guideSetup("Crisp", "Discord")}
      faq={GUIDE_FAQ.Discord}
    />
  );
}
