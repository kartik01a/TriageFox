import type { Metadata } from "next";
import { Guide } from "@/components/site/guide";
import { GUIDE_FAQ, GUIDE_MAPPING, guideSetup } from "@/components/site/guide-content";

export const metadata: Metadata = {
  title: "Crisp to GitHub Issues: turn customer chats into GitHub issues",
  description:
    "Automatically create GitHub issues from Crisp conversations, with priority and type labels and steps to reproduce, in the repository you choose.",
  alternates: { canonical: "/integrations/crisp-to-github" },
};

export default function Page() {
  return (
    <Guide
      slug="crisp-to-github"
      source="Crisp"
      tool="GitHub"
      title="Crisp to GitHub Issues: turn customer chats into GitHub issues"
      description="Automatically create GitHub issues from Crisp conversations, with priority and type labels and steps to reproduce, in the repository you choose."
      mapping={GUIDE_MAPPING.GitHub}
      setup={guideSetup("Crisp", "GitHub")}
      faq={GUIDE_FAQ.GitHub}
    />
  );
}
