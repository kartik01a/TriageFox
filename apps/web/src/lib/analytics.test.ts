import { describe, expect, it } from "vitest";
import { analyticsLocation, isMeasurementId, isTrackedPath } from "./analytics";

describe("analytics", () => {
  it("tracks only the public marketing pages", () => {
    for (const p of [
      "/",
      "/pricing",
      "/integrations",
      "/integrations/crisp-to-linear",
      "/legal/privacy",
      "/signup",
    ])
      expect(isTrackedPath(p), p).toBe(true);
    for (const p of [
      "/app",
      "/app/connections",
      "/admin",
      "/crisp/link",
      "/reset-password",
      "/accept-invitation/abc",
      "/two-factor",
      "/api/health",
      "/integrationsx",
    ])
      expect(isTrackedPath(p), p).toBe(false);
  });

  it("keeps campaign parameters and drops everything else from the address", () => {
    expect(
      analyticsLocation("https://triagefox.com/signup?next=%2Fapp&utm_source=x&token=secret"),
    ).toBe("https://triagefox.com/signup?utm_source=x");
    expect(analyticsLocation("https://triagefox.com/pricing#faq")).toBe(
      "https://triagefox.com/pricing",
    );
  });

  it("accepts only GA4 measurement ids", () => {
    expect(isMeasurementId("G-AB12CD34EF")).toBe(true);
    expect(isMeasurementId("UA-123-1")).toBe(false);
    expect(isMeasurementId("G-x');alert(1)//")).toBe(false);
    expect(isMeasurementId(undefined)).toBe(false);
  });
});
