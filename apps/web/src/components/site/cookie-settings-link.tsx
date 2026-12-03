"use client";

import { CONSENT_RESET_EVENT } from "@/lib/analytics";

/** Shows the analytics consent banner again so the visitor can change their choice. */
export function CookieSettingsLink() {
  return (
    <button
      type="button"
      className="hover:text-foreground"
      onClick={() => window.dispatchEvent(new Event(CONSENT_RESET_EVENT))}
    >
      Cookie settings
    </button>
  );
}
