/**
 * Facts about the product and its operator, used by the public pages (landing, legal, footer, emails).
 * One place, so a change (a new contact address, a company name later) is a one-line edit.
 */
export const SITE = {
  name: "TriageFox",
  /** The person who runs TriageFox (a sole proprietor in India). */
  operator: "Kartik Singh Bisht",
  country: "India",
  repoUrl: "https://github.com/kartik01a/TriageFox",
  /**
   * Whether the GitHub repository is public yet. While false, every link to it (Docs, GitHub, the
   * self-host guide, SECURITY.md) is hidden, because visitors would get a 404. Set it to true in the
   * same change that makes the repository public (docs/launch.md, "Make the repository public").
   */
  repoPublic: true as boolean,
  // Both forward to the owner's inbox through Cloudflare Email Routing. Everything public reads them from here.
  contactEmail: "support@triagefox.com",
  securityEmail: "security@triagefox.com",
  linkedinUrl: "https://www.linkedin.com/company/triagefox",
  /** The 2-minute intro on the home page (YouTube; the poster is served from public/video). */
  introVideo: {
    youtubeId: "IziLSjXS2Xo",
    title: "TriageFox: turn support chats into Jira, Trello, Linear and GitHub tickets",
    poster: "/video/intro.jpg",
  },
} as const;

/** Last time the legal texts were meaningfully changed. Shown at the top of each. */
export const LEGAL_UPDATED = "10 December 2026";
