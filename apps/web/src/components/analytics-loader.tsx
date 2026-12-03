"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import {
  analyticsLocation,
  CONSENT_KEY,
  CONSENT_RESET_EVENT,
  type Consent,
  isTrackedPath,
} from "@/lib/analytics";

type Win = Window & {
  dataLayer?: unknown[];
  gtag?: (...args: unknown[]) => void;
  [key: `ga-disable-${string}`]: boolean | undefined;
};

function readConsent(): Consent | null {
  try {
    const v = localStorage.getItem(CONSENT_KEY);
    return v === "granted" || v === "denied" ? v : null;
  } catch {
    return null;
  }
}

function saveConsent(v: Consent | null) {
  try {
    if (v) localStorage.setItem(CONSENT_KEY, v);
    else localStorage.removeItem(CONSENT_KEY);
  } catch {
    // Storage blocked: the choice lasts for this page only.
  }
}

/** Removes Google Analytics cookies (`_ga`, `_ga_<id>`) when the visitor says no after saying yes. */
function clearGaCookies() {
  const host = window.location.hostname;
  for (const part of document.cookie.split(";")) {
    const name = part.split("=")[0]?.trim();
    if (!name?.startsWith("_ga")) continue;
    for (const domain of ["", `; domain=${host}`, `; domain=.${host.replace(/^www\./, "")}`])
      document.cookie = `${name}=; Max-Age=0; path=/${domain}`;
  }
}

/** Loads gtag.js once, with ad features off. Page views are sent by hand so only tracked pages are counted. */
function loadGtag(id: string, nonce?: string) {
  const w = window as unknown as Win;
  if (w.gtag) return;
  w.dataLayer = w.dataLayer ?? [];
  w.gtag = function gtag() {
    // gtag.js expects the `arguments` object itself, not an array copy.
    // biome-ignore lint/complexity/noArguments: required by gtag.js
    w.dataLayer?.push(arguments);
  };
  w.gtag("js", new Date());
  w.gtag("config", id, {
    send_page_view: false,
    allow_google_signals: false,
    allow_ad_personalization_signals: false,
  });
  const s = document.createElement("script");
  s.async = true;
  s.src = `https://www.googletagmanager.com/gtag/js?id=${encodeURIComponent(id)}`;
  if (nonce) s.nonce = nonce;
  document.head.appendChild(s);
}

export function AnalyticsLoader({
  measurementId,
  nonce,
}: {
  measurementId: string;
  nonce?: string;
}) {
  const pathname = usePathname();
  const tracked = isTrackedPath(pathname);
  const [consent, setConsent] = useState<Consent | null | undefined>(undefined);

  useEffect(() => {
    setConsent(readConsent());
    const reset = () => {
      saveConsent(null);
      setConsent(null);
    };
    window.addEventListener(CONSENT_RESET_EVENT, reset);
    return () => window.removeEventListener(CONSENT_RESET_EVENT, reset);
  }, []);

  useEffect(() => {
    const w = window as unknown as Win;
    // Google's own switch: while it is on, gtag.js sends nothing (product pages, or consent withdrawn).
    w[`ga-disable-${measurementId}`] = !(tracked && consent === "granted");
    if (!tracked || consent !== "granted") return;
    loadGtag(measurementId, nonce);
    w.gtag?.("event", "page_view", {
      page_location: analyticsLocation(
        `${window.location.origin}${pathname}${window.location.search}`,
      ),
      page_title: document.title,
    });
  }, [measurementId, nonce, pathname, tracked, consent]);

  if (!tracked || consent !== null) return null;

  const choose = (v: Consent) => {
    saveConsent(v);
    if (v === "denied") clearGaCookies();
    setConsent(v);
  };

  return (
    <section
      aria-label="Cookie consent"
      className="fixed inset-x-4 bottom-4 z-50 mx-auto max-w-xl rounded-xl border border-border bg-card p-4 shadow-lg sm:inset-x-6"
    >
      <p className="text-sm text-muted-foreground">
        May we use Google Analytics cookies to see which pages are useful and where visitors come
        from? Only on this public website, never inside your workspace.{" "}
        <Link href="/legal/privacy#cookies" className="underline hover:text-foreground">
          Privacy
        </Link>
      </p>
      <div className="mt-3 flex justify-end gap-2">
        <Button variant="outline" size="sm" onClick={() => choose("denied")}>
          No thanks
        </Button>
        <Button size="sm" onClick={() => choose("granted")}>
          Accept
        </Button>
      </div>
    </section>
  );
}
