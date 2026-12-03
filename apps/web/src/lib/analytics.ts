/**
 * Google Analytics on the public website only (ADR 0017). Pure helpers, shared by the loader and tests.
 *
 * Analytics runs only on the marketing pages listed here, never inside the product (/app, /admin), the Crisp
 * plugin page, or pages whose address can carry a one-time token (reset password, invitations).
 */
const TRACKED_EXACT = new Set(["/", "/pricing", "/security", "/support", "/signup", "/login"]);
const TRACKED_PREFIX = ["/integrations", "/legal"];

export function isTrackedPath(pathname: string): boolean {
  if (TRACKED_EXACT.has(pathname)) return true;
  return TRACKED_PREFIX.some((p) => pathname === p || pathname.startsWith(`${p}/`));
}

/** Only `utm_*` campaign parameters are sent to Google; any other query value (e.g. `next=`) is dropped. */
export function analyticsLocation(href: string): string {
  const url = new URL(href);
  const kept = new URLSearchParams();
  for (const [k, v] of url.searchParams) if (k.startsWith("utm_")) kept.set(k, v);
  const query = kept.toString();
  return `${url.origin}${url.pathname}${query ? `?${query}` : ""}`;
}

export function isMeasurementId(id: string | undefined): id is string {
  return !!id && /^G-[A-Z0-9]{4,20}$/.test(id);
}

export const CONSENT_KEY = "tf-analytics-consent";
export type Consent = "granted" | "denied";
/** Fired by the "Cookie settings" link to show the consent banner again. */
export const CONSENT_RESET_EVENT = "tf-analytics-consent-reset";

type Gtag = (...args: unknown[]) => void;

/** Sends an event if the visitor agreed and Google Analytics is loaded; otherwise does nothing. */
export function trackEvent(name: string, params: Record<string, string | number> = {}): void {
  const gtag = (globalThis as { gtag?: Gtag }).gtag;
  if (typeof gtag === "function") gtag("event", name, params);
}
