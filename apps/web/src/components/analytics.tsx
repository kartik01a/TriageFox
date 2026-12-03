import { headers } from "next/headers";
import { isMeasurementId } from "@/lib/analytics";
import { env } from "@/lib/env";
import { AnalyticsLoader } from "./analytics-loader";

/**
 * Google Analytics for the public website (ADR 0017). Rendered only when GA_MEASUREMENT_ID is set; the id is read
 * at run time so one published image works for any install. Nothing loads until the visitor accepts.
 */
export async function Analytics() {
  const id = env().GA_MEASUREMENT_ID;
  if (!isMeasurementId(id)) return null;
  const nonce = (await headers()).get("x-nonce") ?? undefined;
  return <AnalyticsLoader measurementId={id} nonce={nonce} />;
}
