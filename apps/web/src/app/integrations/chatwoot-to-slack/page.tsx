import type { Metadata } from "next";
import { Guide } from "@/components/site/guide";
import {
  CHATWOOT_FAQ,
  GUIDE_FAQ,
  GUIDE_MAPPING,
  guideSetup,
} from "@/components/site/guide-content";

export const metadata: Metadata = {
  title: "Chatwoot to Slack: post customer bug reports in a Slack channel",
  description:
    "Turn Chatwoot conversations into tickets posted in a Slack channel, with priority, steps to reproduce and screenshots, and follow-ups in the thread.",
  alternates: { canonical: "/integrations/chatwoot-to-slack" },
};

export default function Page() {
  return (
    <Guide
      slug="chatwoot-to-slack"
      source="Chatwoot"
      tool="Slack"
      title="Chatwoot to Slack: post customer bug reports in a Slack channel"
      description="Turn Chatwoot conversations into tickets posted in a Slack channel, with priority, steps to reproduce and screenshots, and follow-ups in the thread."
      mapping={GUIDE_MAPPING.Slack}
      setup={guideSetup("Chatwoot", "Slack")}
      faq={[...CHATWOOT_FAQ, ...GUIDE_FAQ.Slack]}
    />
  );
}
