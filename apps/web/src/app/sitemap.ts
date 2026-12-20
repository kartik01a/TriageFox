import type { MetadataRoute } from "next";
import { env } from "@/lib/env";

export const dynamic = "force-dynamic";

export default function sitemap(): MetadataRoute.Sitemap {
  const e = env();
  if (e.APP_MODE !== "hosted") return [];
  const paths = [
    "/",
    "/pricing",
    "/integrations",
    "/integrations/crisp-to-jira",
    "/integrations/crisp-to-trello",
    "/integrations/crisp-to-linear",
    "/integrations/chatwoot-to-jira",
    "/integrations/chatwoot-to-trello",
    "/integrations/chatwoot-to-linear",
    "/integrations/crisp-to-github",
    "/integrations/chatwoot-to-github",
    "/integrations/crisp-to-slack",
    "/integrations/chatwoot-to-slack",
    "/integrations/crisp-to-discord",
    "/integrations/chatwoot-to-discord",
    "/security",
    "/support",
    "/legal/privacy",
    "/legal/terms",
    "/legal/subprocessors",
  ];
  return paths.map((p) => ({
    url: `${e.APP_URL}${p}`,
    changeFrequency: p === "/" ? "weekly" : "monthly",
    priority: p === "/" ? 1 : 0.6,
  }));
}
