# 0017 — Google Analytics on the public website, with consent

- **Status:** Accepted
- **Date:** 2026-12-03

## Context
Promotion is starting (X, Reddit, dev.to, Hashnode, Product Hunt). The owner needs to know which channel brings visitors and, more importantly, sign-ups. Until now the privacy policy said "We do not use advertising or analytics cookies", so adding analytics changes a public promise.

## Decision
- **Google Analytics 4** (the free version), configured by the optional `GA_MEASUREMENT_ID` on the web container. Unset means nothing loads, which is the default for self-hosted installs.
- **Public pages only:** `/`, `/pricing`, `/integrations/*`, `/security`, `/legal/*`, `/support`, `/signup`, `/login` (`isTrackedPath` in `apps/web/src/lib/analytics.ts`). Never `/app`, `/admin`, `/crisp/link`, or pages whose address can carry a one-time token. When a visitor moves from a public page into the product, Google's `ga-disable-<id>` switch stops all sending.
- **Consent first:** nothing from Google loads until the visitor clicks "Accept" in the banner. "No thanks" is remembered, and "Cookie settings" in the footer reopens the choice. Withdrawing consent deletes the `_ga` cookies.
- **Data minimised:** page views are sent by hand with the address stripped to path plus `utm_*` parameters. Google signals and ad personalisation are off. One event: `sign_up` (method `email` after a successful sign-up, `google` when the Google button is clicked).
- The CSP allows Google's analytics domains only when the variable is set.
- Privacy policy (Cookies section) and the subprocessors page say all of this.

## Alternatives considered
- **Cloudflare Web Analytics:** free and needs no cookies, banner or privacy change, but it cannot count sign-ups or campaigns, which is the main question.
- **Plausible / Umami:** privacy-friendly with conversions, but either paid or another service to host and run on the budget.
- **GA4 everywhere:** more data about product use, but it would send workspace URLs and usage to Google, which conflicts with the privacy promises.

## Consequences
- Visitors who decline (often many in Europe) are not counted, so the numbers are a lower bound.
- Google becomes a sub-processor for website analytics, listed on the subprocessors page.
- Product analytics (inside `/app`) stays a separate, later decision (roadmap "Analytics" is about customers' ticket statistics, not this).
