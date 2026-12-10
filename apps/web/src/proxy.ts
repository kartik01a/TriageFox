import { type NextRequest, NextResponse } from "next/server";

/**
 * Sets a Content-Security-Policy with a fresh nonce for every request (docs/security.md §7).
 * Crisp's chat widget (support chat) is allowed explicitly; everything else must be same-origin.
 */
export function proxy(request: NextRequest) {
  const nonce = Buffer.from(crypto.randomUUID()).toString("base64");
  const isDev = process.env.NODE_ENV === "development";
  const crisp = {
    script: "https://client.crisp.chat",
    connect:
      "https://client.crisp.chat https://storage.crisp.chat wss://client.relay.crisp.chat wss://stream.relay.crisp.chat",
    img: "https://client.crisp.chat https://image.crisp.chat https://storage.crisp.chat",
    font: "https://client.crisp.chat",
    style: "https://client.crisp.chat",
    frame: "https://game.crisp.chat",
    // Crisp shows the plugin page in its inbox (app, and the beta inbox its reviewers use) and in the Marketplace.
    ancestors: "https://app.crisp.chat https://beta.app.crisp.chat https://marketplace.crisp.chat",
  };

  // Google Analytics (ADR 0017): allowed only when configured; the loader itself runs only on public pages.
  const ga = process.env.GA_MEASUREMENT_ID
    ? {
        script: " https://www.googletagmanager.com",
        connect:
          " https://*.google-analytics.com https://*.analytics.google.com https://*.googletagmanager.com",
        img: " https://*.google-analytics.com https://*.googletagmanager.com",
      }
    : { script: "", connect: "", img: "" };

  // The home page embeds the intro video from YouTube's privacy-enhanced domain, after a click.
  const video = request.nextUrl.pathname === "/" ? " https://www.youtube-nocookie.com" : "";

  // Only the Crisp link page is shown inside Crisp's inbox (iframe widget); nothing else may be framed.
  // The settings page Crisp frames, and its code form's answer (a redirect back to it).
  const framable =
    request.nextUrl.pathname === "/crisp/link" ||
    request.nextUrl.pathname === "/crisp/link/connect";
  const csp = [
    "default-src 'self'",
    `script-src 'self' 'nonce-${nonce}' 'strict-dynamic' ${crisp.script}${ga.script}${isDev ? " 'unsafe-eval'" : ""}`,
    // Crisp injects inline styles, so style-src cannot be nonce-only while the widget is enabled.
    `style-src 'self' 'unsafe-inline' ${crisp.style}`,
    `img-src 'self' blob: data: ${crisp.img}${ga.img}`,
    `font-src 'self' ${crisp.font}`,
    `connect-src 'self' ${crisp.connect}${ga.connect}${isDev ? " ws://localhost:*" : ""}`,
    `frame-src ${crisp.frame}${video}`,
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    framable ? `frame-ancestors ${crisp.ancestors}` : "frame-ancestors 'none'",
    isDev ? "" : "upgrade-insecure-requests",
  ]
    .filter(Boolean)
    .join("; ");

  const requestHeaders = new Headers(request.headers);
  requestHeaders.set("x-nonce", nonce);
  requestHeaders.set("Content-Security-Policy", csp);

  const response = NextResponse.next({ request: { headers: requestHeaders } });
  response.headers.set("Content-Security-Policy", csp);
  return response;
}

export const config = {
  matcher: [
    {
      source: "/((?!_next/static|_next/image|favicon.ico).*)",
      missing: [
        { type: "header", key: "next-router-prefetch" },
        { type: "header", key: "purpose", value: "prefetch" },
      ],
    },
  ],
};
