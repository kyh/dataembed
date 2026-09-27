import { siteConfig } from "@/lib/site-config";

/**
 * The prose pages, authored once and rendered twice: as JSX by
 * `(marketing)/<page>/page.tsx` and as Markdown by the content-negotiated
 * `/api/markdown` handler, so the two representations cannot drift.
 */

export interface ProseListItem {
  label: string;
  /** When present the label renders as a link. */
  href?: string;
  text?: string;
}

export type ProseBlock =
  | { kind: "paragraph"; text: string }
  | { kind: "heading"; text: string }
  | { kind: "list"; items: ProseListItem[] };

export interface ProsePage {
  /** Route path, also the canonical URL suffix and the sitemap entry. */
  path: `/${string}`;
  /** The page's single `<h1>` and the Markdown `#` heading. */
  heading: string;
  /** `<title>`; the layout appends the site name. */
  title: string;
  /** `<meta name="description">` and the Markdown summary. */
  description: string;
  /** Shown under the heading; omitted for pages that aren't dated policies. */
  updated?: string;
  /** The schema.org page type in the page's JSON-LD. */
  schemaType: "AboutPage" | "ContactPage" | "WebPage";
  blocks: ProseBlock[];
}

/**
 * On-site hrefs that are route handlers rather than App Router pages — the
 * client router would fetch an RSC payload for them and fall back to a full
 * load, so they render as plain `<a>`.
 */
export const rendersOutsideRouter = (href: string): boolean => {
  if (!href.startsWith("/")) {
    return true;
  }
  const lastSegment = href.split(/[?#]/u)[0]?.split("/").pop() ?? "";
  return lastSegment.includes(".");
};

const contactLinks: ProseListItem[] = [
  { href: `mailto:${siteConfig.email}`, label: "Email", text: siteConfig.email },
  {
    href: `${siteConfig.github}/issues`,
    label: "GitHub issues",
    text: "bugs, feature requests and self-hosting questions, answered in public",
  },
  { href: siteConfig.x, label: "X", text: siteConfig.twitter },
];

export const aboutPage: ProsePage = {
  blocks: [
    {
      kind: "paragraph",
      text: `${siteConfig.name} searches the web like a database. You describe the list you want in plain English, and an agent builds it for you as a table: real companies, people, papers, articles or posts, each one checked against your conditions and backed by a quote from the page it came from.`,
    },
    {
      kind: "paragraph",
      text: 'It exists because search engines return pages, not answers to set-shaped questions. "Every seed-stage climate startup in Europe with a technical founder" is a filter over the web, and doing it by hand means dozens of tabs and a spreadsheet you can\'t trust. Dataembed does the tab-opening for you and shows its work.',
    },
    { kind: "heading", text: "How a webset gets built" },
    {
      items: [
        {
          label: "Plan",
          text: "the agent turns your description into search queries, yes/no criteria and enrichment columns you can edit",
        },
        {
          label: "Search",
          text: "each query fans out across Exa, Parallel, Firecrawl and search-grounded models via the Vercel AI Gateway, and the ranked lists are merged",
        },
        {
          label: "Verify",
          text: "every candidate page is fetched and judged against each criterion, with a verbatim evidence quote per verdict",
        },
        {
          label: "Export",
          text: "rows stream into the grid as they finish; download the webset as CSV or JSON, or read it over the API",
        },
      ],
      kind: "list",
    },
    { kind: "heading", text: "Open source" },
    {
      kind: "paragraph",
      text: `${siteConfig.name} is MIT licensed. The whole product — the Next.js app, the agent, the search pipeline — is one repository you can run on your own Postgres with a single AI Gateway key. The hosted version at dataembed.com is the same code.`,
    },
    { kind: "heading", text: "Who makes it" },
    {
      kind: "paragraph",
      text: "Dataembed is built by Kaiyu Hsu, an independent software engineer. It is a small project, not a company with a sales team: questions and bug reports reach the person who wrote the code.",
    },
    { items: contactLinks, kind: "list" },
  ],
  description: `What ${siteConfig.name} is, how a webset gets built, and who makes it.`,
  heading: `About ${siteConfig.name}`,
  path: "/about",
  schemaType: "AboutPage",
  title: "About",
};

export const contactPage: ProsePage = {
  blocks: [
    {
      kind: "paragraph",
      text: `${siteConfig.name} is maintained by one person, so every message reaches someone who can actually change the product. Pick whichever channel fits.`,
    },
    { items: contactLinks, kind: "list" },
    { kind: "heading", text: "What to send where" },
    {
      items: [
        {
          label: "Bugs and feature requests",
          text: "open a GitHub issue with the webset query that misbehaved and what you expected; public issues help the next person with the same problem",
        },
        {
          label: "Account and data requests",
          text: `email ${siteConfig.email} from the address on your account to have your account and websets deleted, or to ask what is stored about you`,
        },
        {
          label: "Hosted plans and higher limits",
          text: `email ${siteConfig.email} with roughly how many websets you run and how large they are`,
        },
        {
          label: "Security issues",
          text: `email ${siteConfig.email} rather than opening a public issue`,
        },
      ],
      kind: "list",
    },
    {
      kind: "paragraph",
      text: "There is no phone line and no office to visit; email and GitHub are the whole support surface.",
    },
  ],
  description: `How to reach the maker of ${siteConfig.name}: email and GitHub issues.`,
  heading: `Contact ${siteConfig.name}`,
  path: "/contact",
  schemaType: "ContactPage",
  title: "Contact",
};

export const privacyPage: ProsePage = {
  blocks: [
    {
      kind: "paragraph",
      text: "Dataembed is an open-source web research tool. This page describes what the hosted version at dataembed.com collects and why. Short version: we collect the minimum needed to run the service, and nothing is sold or used for advertising.",
    },
    { kind: "heading", text: "What we collect" },
    {
      kind: "paragraph",
      text: "If you create an account, we store your email address and name (from email signup or GitHub OAuth) so you can sign in and keep your websets. Each sign-in session records the IP address and browser user agent it was created from, which the authentication library uses to keep sessions secure.",
    },
    {
      kind: "paragraph",
      text: "We store the websets you create: your queries, the criteria and columns the agent plans, and the results it finds.",
    },
    {
      kind: "paragraph",
      text: "If you use Dataembed without an account, we store a hashed version of your IP address. It's used only to enforce anonymous rate limits, and we can't recover the original address from it. Your browser also keeps the ids of websets you created anonymously in local storage, so they can move into your account if you sign up later.",
    },
    { kind: "heading", text: "Where your data goes" },
    {
      kind: "paragraph",
      text: "Running a webset sends your search queries to third-party search providers — Exa, Parallel, Firecrawl, and model providers via the Vercel AI Gateway. Each provider handles that data under its own privacy policy. Your account details are never shared with them.",
    },
    {
      kind: "paragraph",
      text: "The site is hosted on Vercel and its database is a managed Postgres instance. Password-reset emails are sent through Resend, which receives only your email address and the reset link.",
    },
    { kind: "heading", text: "What we don't do" },
    {
      kind: "paragraph",
      text: "We don't sell your data, show ads, run analytics, or use cross-site tracking. The only cookie we set is the session cookie that keeps you signed in.",
    },
    { kind: "heading", text: "Deleting your data" },
    {
      kind: "paragraph",
      text: `Email ${siteConfig.email} or open an issue on GitHub and we'll delete your account and everything associated with it. You can delete individual websets yourself at any time. If you'd rather nothing touch our servers at all, Dataembed is open source and self-hostable.`,
    },
    { kind: "heading", text: "Changes and contact" },
    {
      kind: "paragraph",
      text: `If this policy changes, we'll update this page and the date above. Questions or requests: ${siteConfig.email}.`,
    },
  ],
  description: "What Dataembed collects, why, and where your queries go.",
  heading: "Privacy Policy",
  path: "/privacy",
  schemaType: "WebPage",
  title: "Privacy Policy",
  updated: "September 26, 2026",
};

export const termsPage: ProsePage = {
  blocks: [
    {
      kind: "paragraph",
      text: "These terms apply when you use the hosted version of Dataembed. By using the service you agree to them. They're intentionally short — read the whole thing.",
    },
    { kind: "heading", text: "The service" },
    {
      kind: "paragraph",
      text: "Dataembed turns natural-language descriptions into structured datasets by searching the web through third-party providers. These terms cover the hosted service only — the open source code is governed by its own license, and self-hosted instances are entirely yours.",
    },
    { kind: "heading", text: "Your account and content" },
    {
      kind: "paragraph",
      text: "You own the websets you create. Keep your credentials safe; you're responsible for activity under your account. Anonymous use is allowed within the published rate limits.",
    },
    { kind: "heading", text: "Acceptable use" },
    {
      kind: "paragraph",
      text: "Don't circumvent rate limits, put abusive load on the service, or use it for anything illegal. We may suspend accounts or block traffic that violates this.",
    },
    { kind: "heading", text: "Results come from the web" },
    {
      kind: "paragraph",
      text: "Websets are built from third-party search results and pages, verified by an AI agent. Verification reduces errors but doesn't eliminate them — check the cited evidence before relying on any row.",
    },
    { kind: "heading", text: "No warranty" },
    {
      kind: "paragraph",
      text: "The service is provided \"as is\", without warranty of any kind. We don't guarantee uptime or that your data will never be lost — export anything you can't afford to lose. To the maximum extent permitted by law, our liability for any claim related to the service is limited to the amount you paid us for it.",
    },
    { kind: "heading", text: "Changes" },
    {
      kind: "paragraph",
      text: "We may update these terms as the service evolves. Material changes will be reflected on this page with an updated date. Continuing to use the service after a change means you accept the new terms.",
    },
  ],
  description: "The terms that apply to the hosted version of Dataembed.",
  heading: "Terms of Service",
  path: "/terms",
  schemaType: "WebPage",
  title: "Terms of Service",
  updated: "July 9, 2026",
};

export const prosePages: ProsePage[] = [aboutPage, contactPage, privacyPage, termsPage];

export const findProsePage = (pathname: string): ProsePage | undefined =>
  prosePages.find((page) => page.path === pathname);
