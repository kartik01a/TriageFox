import type { Metadata } from "next";
import { Guide } from "@/components/site/guide";
import { GUIDE_FAQ, GUIDE_MAPPING, guideSetup } from "@/components/site/guide-content";

export const metadata: Metadata = {
  title: "Crisp to Slack: post customer bug reports in a Slack channel",
  description:
    "Turn Crisp conversations into tickets posted in a Slack channel, with priority, steps to reproduce and screenshots, and follow-ups in the thread.",
  alternates: { canonical: "/integrations/crisp-to-slack" },
};

export default function Page() {
  return (
    <Guide
      slug="crisp-to-slack"
      source="Crisp"
      tool="Slack"
      title="Crisp to Slack: post customer bug reports in a Slack channel"
      description="Turn Crisp conversations into tickets posted in a Slack channel, with priority, steps to reproduce and screenshots, and follow-ups in the thread."
      mapping={GUIDE_MAPPING.Slack}
      setup={guideSetup("Crisp", "Slack")}
      faq={GUIDE_FAQ.Slack}
    />
  );
}
