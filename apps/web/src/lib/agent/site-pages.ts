import GithubSlugger from "github-slugger";

import { siteConfig } from "@/lib/site-config";

import type { ProsePagePath } from "./prose-paths";

/**
 * The prose pages, authored once and rendered twice: as JSX by
 * `(marketing)/<page>/page.tsx` and as Markdown by the content-negotiated
 * `/api/markdown` handler, so the two representations cannot drift.
 *
 * Text may carry two inline constructs, `**strong**` and `[label](href)`. The
 * Markdown handler emits them as written (making on-site hrefs absolute) and the
 * JSX renderer turns them into elements, both through `parseInline`.
 */

/**
 * A bullet: a highlighted label (a link when `href` is set) with optional
 * trailing text, or plain text alone.
 */
export type ProseListItem =
  | { label: string; href?: string; text?: string }
  | { label?: undefined; href?: undefined; text: string };

export type ProseBlock =
  | { kind: "paragraph"; text: string }
  /** A section heading; `level: 3` is a subsection within one. */
  | { kind: "heading"; level?: 3; text: string }
  | { kind: "list"; items: ProseListItem[] }
  /** Every row holds one cell per column. */
  | { kind: "table"; columns: string[]; rows: string[][] }
  | { kind: "divider" };

export interface ProsePage {
  /** Route path, also the canonical URL suffix and the sitemap entry. */
  path: ProsePagePath;
  /** The page's single `<h1>` and the Markdown `#` heading. */
  heading: string;
  /** `<title>`; the layout appends the site name. */
  title: string;
  /** `<meta name="description">` and the Markdown summary. */
  description: string;
  /** The dated line under the heading of a policy; omitted for undated pages. */
  dateline?: string;
  /** The schema.org page type in the page's JSON-LD. */
  schemaType: "AboutPage" | "ContactPage" | "WebPage";
  blocks: ProseBlock[];
}

type InlineSpan =
  | { kind: "text"; start: number; text: string }
  | { kind: "strong"; start: number; text: string }
  | { href: string; kind: "link"; start: number; text: string };

const INLINE_MARKUP = /\*\*(?<strong>[^*]+)\*\*|\[(?<label>[^\]]+)\]\((?<href>[^)\s]+)\)/gu;

/**
 * Splits text on its inline markup. `start` is the span's offset in `text`,
 * which keeps sibling spans distinct even when two read the same.
 */
export const parseInline = (text: string): InlineSpan[] => {
  const spans: InlineSpan[] = [];
  let cursor = 0;
  for (const match of text.matchAll(INLINE_MARKUP)) {
    if (match.index > cursor) {
      spans.push({ kind: "text", start: cursor, text: text.slice(cursor, match.index) });
    }
    const strong = match.groups?.strong;
    const label = match.groups?.label;
    const href = match.groups?.href;
    if (strong) {
      spans.push({ kind: "strong", start: match.index, text: strong });
    } else if (label && href) {
      spans.push({ href, kind: "link", start: match.index, text: label });
    }
    cursor = match.index + match[0].length;
  }
  if (cursor < text.length) {
    spans.push({ kind: "text", start: cursor, text: text.slice(cursor) });
  }
  return spans;
};

/**
 * Every heading's anchor, in document order: the one GitHub-flavoured Markdown
 * gives it (github-slugger, as fumadocs does for the docs), repeats suffixed
 * `-1`, `-2`. The HTML page uses it as the heading's `id`, so an in-page link
 * works in both representations.
 */
export const headingAnchors = (blocks: ProseBlock[]): Map<ProseBlock, string> => {
  const slugger = new GithubSlugger();
  const anchors = new Map<ProseBlock, string>();
  for (const block of blocks) {
    if (block.kind === "heading") {
      anchors.set(block, slugger.slug(block.text));
    }
  }
  return anchors;
};

export const listItemKey = (item: ProseListItem): string =>
  item.label === undefined ? item.text : item.label;

/** A React key for a block, unique within its page. */
export const blockKey = (block: ProseBlock, anchors: Map<ProseBlock, string>): string => {
  if (block.kind === "heading") {
    return anchors.get(block) ?? block.text;
  }
  if (block.kind === "list") {
    const [first] = block.items;
    return first ? listItemKey(first) : "list";
  }
  if (block.kind === "table") {
    return block.columns.join("|");
  }
  if (block.kind === "divider") {
    return "divider";
  }
  return block.text;
};

const p = (text: string): ProseBlock => ({ kind: "paragraph", text });
const h2 = (text: string): ProseBlock => ({ kind: "heading", text });
const h3 = (text: string): ProseBlock => ({ kind: "heading", level: 3, text });
const list = (items: ProseListItem[]): ProseBlock => ({ items, kind: "list" });
const bullets = (...texts: string[]): ProseBlock => list(texts.map((text) => ({ text })));
const table = (columns: string[], rows: string[][]): ProseBlock => ({
  columns,
  kind: "table",
  rows,
});
const divider: ProseBlock = { kind: "divider" };

/** Links each top-level heading of `sections`, by the anchor the page gives it. */
const sectionIndex = (sections: ProseBlock[]): ProseBlock =>
  list(
    [...headingAnchors(sections)].flatMap(([block, anchor]) =>
      block.kind === "heading" && block.level === undefined
        ? [{ href: `#${anchor}`, label: block.text }]
        : [],
    ),
  );

const contactLinks: ProseListItem[] = [
  { href: `mailto:${siteConfig.email}`, label: "Email", text: siteConfig.email },
  { href: siteConfig.x, label: "X", text: siteConfig.twitter },
];

export const aboutPage: ProsePage = {
  blocks: [
    p(
      `${siteConfig.name} is a CRM you can rebuild. A CRM is a view on a database, and ${siteConfig.name} is that view: your Postgres, an AI that can do anything you can, and views, layouts and plugins you rearrange by asking.`,
    ),
    p(
      "It exists because most CRMs make you choose between owning your data and having good tools on top of it. Here every customer record stays a row in your database, and the grid, the SQL console, the built-in agent and any agent you bring all work on it through one API that checks permissions and logs who changed what.",
    ),
    h2("What you get"),
    list([
      {
        label: "Your database",
        text: "connect a Postgres and every table is browsable, editable and queryable in place, read-write by default, with schema changes behind their own grant; rows are never copied",
      },
      {
        label: "A database client",
        text: "inline edits, a side panel that follows foreign keys, CSV import with a dry run, CSV and JSON export, a read-only SQL console, aggregates and charts, and typed schema changes that show their SQL first",
      },
      {
        label: "One agent",
        text: "the side-panel copilot, AI fill over a column, web-search imports and plugin building run on one agent on Claude Managed Agents; your own agent gets the same tools over MCP by signing in or with a read, write or admin key",
      },
      {
        label: "Undo first",
        text: "record edits and view, layout and plugin changes run at once and can be undone from the activity log; what can't be undone, such as a delete or a schema change, waits for a person's approval when an agent asks for it",
      },
      {
        label: "Your views, or everyone's",
        text: "every view and page layout has an Everyone layer and a Just-me layer; ask the agent for a change and it applies live to yours",
      },
      {
        label: "Plugins",
        text: "the core ships as plugins on the same API; plugins built inside the app are a UI spec, with a sandboxed frame as the escape hatch",
      },
    ]),
    h2("Who makes it"),
    p(
      "Dataembed is built by Kaiyu Hsu, an independent software engineer. It is a small project, not a company with a sales team: questions and bug reports reach the person who wrote the code.",
    ),
    list(contactLinks),
  ],
  description: `What ${siteConfig.name} is, what it gives you, and who makes it.`,
  heading: `About ${siteConfig.name}`,
  path: "/about",
  schemaType: "AboutPage",
  title: "About",
};

export const contactPage: ProsePage = {
  blocks: [
    p(
      `${siteConfig.name} is maintained by one person, so every message reaches someone who can actually change the product.`,
    ),
    list(contactLinks),
    h2("What to send where"),
    list([
      {
        label: "Bugs and feature requests",
        text: `email ${siteConfig.email} with what you did, what happened and what you expected`,
      },
      {
        label: "Account and data requests",
        text: `email ${siteConfig.email} from the address on your account to have your account and workspace deleted, or to ask what is stored about you`,
      },
      {
        label: "Plugins and integrations",
        text: `email ${siteConfig.email} with the plugin or data source you would like to see`,
      },
      {
        label: "Security issues",
        text: `email ${siteConfig.email} with steps to reproduce; please don't disclose details publicly`,
      },
    ]),
    p("There is no phone line and no office to visit; email is the whole support surface."),
  ],
  description: `How to reach the maker of ${siteConfig.name} by email.`,
  heading: `Contact ${siteConfig.name}`,
  path: "/contact",
  schemaType: "ContactPage",
  title: "Contact",
};

/*
 * The Privacy Policy and Terms of Use follow General Legal's templates
 * (the GDPR-enhanced Privacy Policy and the Terms of Use with JAMS
 * arbitration), adapted so every sentence describes what this codebase
 * actually does. Re-check a claim against the code before changing it.
 */

const NAME = siteConfig.name;
const NAME_CAPS = NAME.toUpperCase();
const EMAIL = `[${siteConfig.email}](mailto:${siteConfig.email})`;
const REVISED = "November 8, 2026";

const GENERAL_LEGAL_CREDIT =
  'This template was prepared and made publicly available by General Legal, PC ("General Legal"). It is provided for general reference purposes only and does not constitute, and should not be construed as, legal advice, or an endorsement or review of any particular transaction in which it is used. Use of this template does not create an attorney-client relationship with General Legal. General Legal has not reviewed, and takes no position on, any modifications made to this document or the deal terms it is used to document.';

const PURPOSES =
  "Service delivery and operations; Compliance and protection; Data sharing in the context of corporate events";
const ADVISORS_AUTHORITIES_TRANSFEREES =
  "professional advisors; authorities and others; business transferees";
const CONTENT_RECIPIENTS = `Service providers (hosting, database and AI, including AI web search); third parties you designate, such as the databases you connect and the agents and apps you give access; ${ADVISORS_AUTHORITIES_TRANSFEREES}`;

const privacySections: ProseBlock[] = [
  h2("Personal information we collect"),
  p(
    "**Information you provide to us.** Personal information you may provide to us through the Service or otherwise includes:",
  ),
  bullets(
    '**Contact data**, such as your email address and your name, and the email addresses of the people you invite to a workspace, who may not have an account, and the email address you leave on the waitlist. If you sign up with an email address, the Service uses the part of the address before the "@" as your name.',
    "**Profile data**, such as the password that you may set to establish an online account on the Service, which we store only in hashed form.",
    "**Communications data** based on our exchanges with you, including when you contact us by email, through social media, or otherwise.",
    "**User-generated content and input data**, such as the content of your workspace: the views, page layouts and plugins you or an agent make, for everyone or just for yourself; the labels and descriptions you give tables and fields; plugin settings, including the standing instructions you give the Service's agent; the notes you leave on records; the activity log of who changed what through the Service, including the SQL of schema changes; the messages you send to the copilot and its replies; what you ask an AI fill or a web-search import to do; and the changes an agent or app asks for that wait for approval, as well as associated metadata. Metadata includes information on how, when, where and by whom a piece of content was created and how it has been changed. The records you create, edit or import pass through the Service to the database they belong to, which stores them (see Databases you connect, below). Where the Service offers a sample database, your workspace's copy of it, with what you add to it, is stored on a database server we run.",
    "**Credentials for other services**, such as the password of a database you connect, which we store encrypted and use only to act on your instructions, and the workspace API keys you create, which we store only as a one-way hash with a short display prefix. We store a connected database's address and user name unencrypted. For each app you connect over OAuth, we keep its registration details (such as its name, web address and contact addresses), the permissions you grant it and its tokens, which we store only as a one-way hash. If you give a password or key to the copilot in chat instead of entering it on a Settings page, or have an agent create a workspace API key, that value reaches Anthropic and stays in that agent session's history until the session is deleted (see [Retention](#retention)), outside this encryption and hashing.",
    "**Other data** not specifically listed here, which we will use as described in this Privacy Policy or as otherwise disclosed at the time of collection.",
  ),
  p(
    "**Third-party sources.** We may combine personal information we receive from you with personal information falling within one of the categories identified above that we obtain from other sources, such as:",
  ),
  bullets(
    "**Databases you connect**, whose tables the Service reads, and changes when you allow it, to show and edit your records. We do not copy their rows into our database; we store what the Service adds to them: the activity log of changes made through the Service, which for 90 days keeps the values each change replaced and set, with the sources an AI fill cited for them, and, for as long as it keeps the change, the key of each record it refers to (the text of the row's primary key, which is personal information if the key is, for example, an email address); and the metadata of their tables, such as table and column names, column types, the labels of enumerated values and an estimate of each table's row count. Rows an agent reads are different: they become part of its agent session, so they reach Anthropic and stay in that session's history until it is deleted (see [Retention](#retention)).",
    "**Public sources**, such as the publicly available web pages, including public profiles and posts, that the Service's agent searches and reads when you ask it to find records on the web, to fill a field or to look something up.",
    "**Third-party services**, such as GitHub, that you use to log into your Service account. This data includes your name (or, if you have not set one, your GitHub username), the email address of your GitHub account, your profile picture and your GitHub account ID, together with the access token GitHub issues for the sign-in, which we store encrypted, as made available to us based on your account settings on that service.",
    "**Service providers** that provide services on our behalf or help us operate the Service or our business, such as Anthropic, whose web search returns results when the Service's agent searches the web for you.",
  ),
  p(
    "**Automatic data collection.** We and our service providers may automatically log information about you, your computer or mobile device, and your interaction over time with the Service, our communications and other online services, such as:",
  ),
  bullets(
    "**Device data**, such as your IP address and the user agent your browser sends, which identifies your browser type and version and your operating system. Each sign-in session records the IP address and user agent it was created from and the rate limiter on our sign-in service records the IP address of each request your browser makes to it, except the automatic check of whether you are signed in. Joining the waitlist records the request's IP address in a counter that limits how often one address can join.",
  ),
  p(
    "For more information concerning our automatic collection of data, please see the [Tracking & Other Technologies](#tracking--other-technologies) section below.",
  ),
  p(
    "**Data about others.** A CRM holds information about other people: the records you create, import or connect, and the results the Service finds on public web pages, may include personal information about other individuals, such as their names, contact details, roles, employers and notes about your dealings with them. You are responsible for having a lawful basis to process it, and please do not use the Service to compile information about a person unless the law allows you to do so.",
  ),

  h2("Tracking & Other Technologies"),
  p(
    "**Cookies and other technologies.** Some of our automatic data collection is facilitated by cookies and other technologies. The Service uses the following, by category:",
  ),
  bullets(
    "**Essential.** These are necessary to allow the technical operation of the Service (e.g., they keep you signed in). The Service's pages set two first-party cookies, both served by us: a session cookie that keeps you signed in, which expires after seven days unless your use of the Service renews it and is deleted when you sign out; and, only while you sign in with GitHub, a cookie that expires after five minutes and protects that sign-in from forgery. You can block or delete them in your browser settings, but you will then be unable to sign in.",
    "**Functionality / performance.** These enhance the functionality of the Service. Your browser keeps a few things in browser web storage (local storage): whether you use the light or dark theme, whether the side panel is open, which copilot conversation it shows in each workspace, and the query you are writing in each workspace's SQL console. This storage is first-party and stays in your browser until you clear it in your browser settings, which resets those preferences and discards those drafts.",
    "**Analytics.** The Service does not use analytics cookies or any other analytics technology.",
  ),
  p(
    "The Service shows no ads. We do not use advertising or social media cookies, and nothing on the Service tracks you across other websites.",
  ),
  p(
    "**Chat and other artificial intelligence (\"AI\") technologies**, such as Anthropic's Claude models, which we run through Claude Managed Agents to operate the AI features of the Service: the copilot you can chat with, AI fill, which computes a field's values for many records from a prompt, finding records on the web to import, and building plugins and views. Each copilot conversation and each such job is an agent session at Anthropic, which acts for whoever started it and reaches the Service only through our MCP server. Anthropic may access and use your name and role in the workspace, your messages to the copilot, including any password or key you type there, the prompts and descriptions you write, the page you are on when you send a message, your workspace's standing instructions for the agent, and whatever the agent's tools return. That can include records it reads from a database you connected, the names and email addresses of your workspace's members, the email addresses of people invited to it, the names in its activity log, the host and user name of a connected database (when an owner or admin uses the copilot) and a workspace API key an agent creates. Anthropic's web search and web fetch tools may access and use the search queries and web addresses the agent writes, which can contain record values, in each case to facilitate the provision of the Service.",
  ),
  p(
    "For information concerning your choices with respect to the use of tracking technologies, see the [Your choices](#your-choices) section below.",
  ),

  h2("How we use your personal information"),
  p(
    "We may use your personal information for the following purposes or as otherwise described at the time of collection:",
  ),
  p("**Service delivery and operations.** We may use your personal information to:"),
  bullets(
    "provide the Service, including storing your workspace, showing and changing your records, and running the AI features and plugins you use;",
    "enable security features of the Service, such as limiting how often anyone can try to sign in or join the waitlist;",
    "establish and maintain your user profile and workspace on the Service;",
    "communicate with you about the Service, including by sending Service-related announcements, updates, security alerts, and support and administrative messages, such as password-reset emails and the email that lets you in from the waitlist; and",
    "provide support for the Service, and respond to your requests, questions and feedback.",
  ),
  p("**Compliance and protection.** We may use your personal information to:"),
  bullets(
    "comply with applicable laws, lawful requests, and legal process, such as to respond to subpoenas, investigations or requests from government authorities;",
    "protect our, your or others' rights, privacy, safety or property (including by making and defending legal claims);",
    "audit our internal processes for compliance with legal and contractual requirements or our internal policies;",
    "enforce the terms and conditions that govern the Service; and",
    "prevent, identify, investigate and deter fraudulent, harmful, unauthorized, unethical or illegal activity, including cyberattacks and identity theft.",
  ),
  p(
    "**Data sharing in the context of corporate events.** We may share certain personal information in the context of actual or prospective corporate events – for more information, see [How we share your personal information](#how-we-share-your-personal-information), below.",
  ),
  p(
    "**To create aggregated, de-identified and/or anonymized data.** We may create aggregated, de-identified and/or anonymized data from your personal information and other individuals whose personal information we collect. We make personal information into de-identified and/or anonymized data by removing information that makes the data identifiable to you and we will not attempt to reidentify any such data. We may use this aggregated, de-identified and/or anonymized data and share it with third parties for our lawful business purposes, including analyzing and improving the Service and promoting our business.",
  ),
  p(
    "**Further uses.** In some cases, we may use your personal information for further uses, in which case we will ask for your consent to use your personal information for those further purposes if they are not compatible with the initial purpose for which information was collected.",
  ),

  h2("Retention"),
  p(
    "We generally retain personal information to fulfill the purposes for which we collected it, including for the purposes of satisfying any legal, accounting, or reporting requirements, establishing or defending legal claims, or for fraud prevention purposes. To determine the appropriate retention period for personal information, we may consider factors such as the amount, nature, and sensitivity of the personal information, the potential risk of harm from unauthorized use or disclosure of your personal information, the purposes for which we process your personal information and whether we can achieve those purposes through other means, and the applicable legal requirements.",
  ),
  p(
    "When we no longer require the personal information we have collected about you, we may either delete it, anonymize it, or isolate it from further processing.",
  ),
  p("Specifically:"),
  bullets(
    "We keep your account information, including the access token of a GitHub sign-in, until your account is closed, and your workspace's content until it is deleted, either by you or by us when we close your account at your request, except as described below.",
    "Deleting a record deletes its row from the database it is in. The activity log keeps who changed what, the notes left on records and the SQL of schema changes until the workspace is deleted or, for an entry about a table, until its data source is disconnected. The values a change replaced and set, the sources an AI fill cited for them and the settings a view or layout change saved are cleared 90 days after the change, which can then no longer be undone.",
    "The connection details of a database you connect, including its encrypted password, and the metadata of its tables are kept until you disconnect it, which also deletes its views and activity in the Service and leaves the database itself unchanged. Where the Service offers the sample database, disconnecting it or deleting the workspace deletes your workspace's copy. Workspace API keys are kept, as a hash, until the workspace is deleted; revoking one stops it working at once.",
    "A copilot conversation is an agent session at Anthropic, which holds your messages, the copilot's replies and the results of its tools, including rows it read from a database you connected and any password or key given to it in chat; the Service keeps the conversation's title, the start of your first message. Deleting a conversation deletes its agent session at Anthropic, and then the title. The sessions of someone who leaves or is removed from a workspace, or closes their account, are deleted the same way, and a workspace's sessions are deleted before the workspace is. A deletion that fails is retried.",
    "A job, such as an AI fill or a web-search import, runs in an agent session of its own, which is deleted at Anthropic once the job ends. The Service keeps the job's record (what it was asked to do, who started it, when it ran, how it ended and what it cost) until the workspace is deleted.",
    "A change an agent or app asks for that cannot be undone waits up to 24 hours for a person's approval. Its request (what was asked, encrypted, with a summary of it, who asked, who decided and, encrypted, the result) is kept until the workspace is deleted.",
    "A sign-in session expires after seven days unless your use of the Service renews it. Signing out deletes that session's record, including the IP address and user agent stored with it; the record of a session that expires without a sign-out is kept until your account is closed.",
    "The rate limiters keep the IP address of each request to our sign-in service, and of each request to join the waitlist, in a counter. A counter is kept for at least five minutes and is deleted when a later request to the sign-in service clears old counters, which has no fixed deadline.",
    "What your browser keeps in local storage stays there until you clear it.",
    "A password-reset link expires one hour after it is sent.",
    "An invitation to a workspace expires after seven days. Its record, with the invitee's email address, is kept whatever became of it, until the workspace or the inviter's account is deleted.",
    "The email address you leave on the waitlist, with when you joined and whether and when you were let in, is kept until you ask us to remove it, including after you create an account.",
    "The permissions you grant an app connected over OAuth and its hashed tokens are kept until the grant ends, which happens when someone revokes it, when the person who connected the app leaves or is removed from the workspace, resets their password or closes their account, and when the workspace is deleted. Each access token lasts one hour and each refresh token 30 days. An app's registration details are not tied to a workspace, and we keep them after that.",
  ),

  h2("How we share your personal information"),
  p(
    "We may share your personal information with the following parties (or as otherwise described in this Privacy Policy, in other applicable notices, or at the time of collection). We do not sell your personal information or share it with advertisers.",
  ),
  p(
    "**Service providers.** Third parties that provide services on our behalf or help us operate the Service or our business (such as hosting, information technology, AI providers and email delivery). They include:",
  ),
  bullets(
    "**Vercel**, which hosts the Service;",
    "a hosted Postgres database provider, which stores your account and everything the Service keeps for your workspace, such as its configuration, its activity log and the records of its jobs and approval requests;",
    "**Anthropic**, which runs the Service's AI agent on Claude Managed Agents: its Claude models answer the copilot and do the jobs you start, such as AI fill and web-search imports, from your messages, prompts and descriptions, the page you are on, your workspace's instructions for the agent and the results of the agent's tools, which can include records it reads and member, activity and connection details; each agent session, with its history, the files in the container Anthropic runs it in and, in a vault, its short-lived token for our MCP server, stays at Anthropic until it is deleted; and its web search and web fetch tools run the agent's searches and fetch the pages it reads; and",
    "**Resend**, which sends password-reset emails, workspace invitations and the email that lets you in from the waitlist. For a password reset it receives your email address and the reset link; for an invitation it receives the invitee's email address, the inviter's name, the inviter's email address once verified, the workspace's name, the role offered and the invitation link; for the waitlist it receives your email address and a link to sign up.",
  ),
  p("Anthropic handles the data it receives under its own terms and privacy policy."),
  p(
    "**Third parties designated by you.** We may share your personal information with third parties where you have instructed us or provided your consent to do so, including the databases you connect, which receive the changes you make to their records, the agents and scripts you give a workspace API key, which can read and change your workspace within the scopes you choose, and the apps you connect over OAuth, which can read and change it within the permissions you grant.",
  ),
  p(
    "**Linked third-party services.** If you log into the Service with, or otherwise link your Service account to, a social media or other third-party service, such as GitHub, we may share your personal information with that third-party service. The third party's use of the shared information will be governed by its privacy policy and the settings associated with your account with the third-party service.",
  ),
  p(
    "**Professional advisors.** Professional advisors, such as lawyers, auditors, bankers and insurers, in the course of the professional services that they render to us.",
  ),
  p(
    "**Authorities and others.** Law enforcement, government authorities, and private parties, as we believe in good faith to be necessary or appropriate for the Compliance and protection purposes described above.",
  ),
  p(
    `**Business transferees.** We may disclose personal information in the context of actual or prospective business transactions (e.g., investments in ${NAME}, financing of ${NAME}, or the sale, transfer or merger of all or part of ${NAME} or its assets). For example, we may need to share certain personal information with prospective counterparties and their advisers. We may also disclose your personal information to an acquirer, successor, or assignee of ${NAME} as part of any merger, acquisition, sale of assets, or similar transaction, and/or in the event of an insolvency, bankruptcy, or receivership in which personal information is transferred to one or more third parties as one of our business assets.`,
  ),
  p(
    "**Other users and the public.** Your workspace is visible only to the people signed in to it, to the API keys you create for it, to the apps connected to it over OAuth and to the Service's agent sessions acting for any of them. Information you choose to share with others, such as data you read through the API or make available to an agent, can be seen, collected and used by others, including being cached, copied, screen captured or stored elsewhere by others (e.g., search engines), and we are not responsible for any such use of this information.",
  ),

  h2("Your choices"),
  p(
    "In this section, we describe the rights and choices available to all users. Users who are located in certain U.S. states and Europe can find additional information about their rights below.",
  ),
  p(
    `**Access or update your information.** If you have registered for an account with us through the Service, you may review your account's email address and your workspace by logging into the account, and you can change your password through "Forgot password?" on the sign-in page. To review or update other account information, email us at ${EMAIL}.`,
  ),
  p(
    "**Cookies and other technologies.** Most browsers let you remove or reject cookies. To do this, follow the instructions in your browser settings. Many browsers accept cookies by default until you change your settings. Please note that if you set your browser to disable cookies, the Service may not work properly: you will not be able to sign in. You can also clear your browser's local storage, which resets your theme and side panel preferences and discards your SQL console drafts.",
  ),
  p(
    '**Do Not Track.** Some Internet browsers may be configured to send "Do Not Track" signals to the online services that you visit. We currently do not respond to "Do Not Track" signals because the Service does not track you across other websites.',
  ),
  p(
    "**Declining to provide information.** We need to collect personal information to provide certain services. If you do not provide the information we identify as required or mandatory, we may not be able to provide those services.",
  ),
  p(
    "**Linked third-party platforms.** If you choose to connect to the Service through your social media account or other third-party platform, such as GitHub, you may be able to use your settings in your account with that platform to limit the information we receive from it. If you revoke our ability to access information from a third-party platform, that choice will not apply to information that we have already received from that third party.",
  ),
  p(
    `**Delete your content or close your account.** You can delete records and views, disconnect databases and revoke API keys yourself at any time, in the Service or through the JSON API, and delete your copilot conversations in the Service, which deletes their agent sessions at Anthropic. To close your account, email ${EMAIL} from the address on your account: we will delete your workspace and everything the Service stores in it, including its agent sessions at Anthropic, and then your account and what depends on it, such as your sign-in sessions, your GitHub link, your memberships, your own versions of views and layouts, your agent sessions in other workspaces and the permissions you granted connected apps. Some information about you stays after that. Other workspaces you were a member of keep your name as the author of what you did there, including in their activity logs, their approval requests and the API keys that an app you connected made, and their record of an invitation you received keeps your email address. See [Retention](#retention) for how long these last and for other records that can outlast your account, such as your waitlist entry, rate-limit counters and the registration details of connected apps. A database you connected is not changed when your account is closed.`,
  ),

  h2("Other sites and services"),
  p(
    "The Service may contain links to websites, mobile applications, and other online services operated by third parties. In addition, our content may be integrated into web pages or other online services that are not associated with us. These links and integrations are not an endorsement of, or representation that we are affiliated with, any third party. We do not control websites, mobile applications or online services operated by third parties, and we are not responsible for their actions. We encourage you to read the privacy policies of the other websites, mobile applications and online services you use.",
  ),

  h2("Security"),
  p(
    "We employ technical, organizational and physical safeguards designed to protect the personal information we collect. However, security risk is inherent in all internet and information technologies and we cannot guarantee the security of your personal information.",
  ),

  h2("International data transfer"),
  p(
    "We are based in the United States and may use service providers that operate in other countries. Your personal information may be transferred to the United States or other locations where privacy laws may not be as protective as those in your state, province, or country.",
  ),
  p(
    "Users in Europe should read the important information provided [below](#data-processing-outside-europe) about transfer of personal information outside of Europe.",
  ),

  h2("Children"),
  p(
    "The Service is not intended for use by anyone under 18 years of age. If you are a parent or guardian of a child from whom you believe we have collected personal information in a manner prohibited by law, please contact us. If we learn that we have collected personal information through the Service from a child without the consent of the child's parent or guardian as required by law, we will comply with applicable legal requirements to delete the information.",
  ),

  h2("Changes to this Privacy Policy"),
  p(
    "We reserve the right to modify this Privacy Policy at any time. If we make material changes to this Privacy Policy, we will notify you by updating the date of this Privacy Policy and posting it on the Service or other appropriate means. Any modifications to this Privacy Policy will be effective upon our posting the modified version (or as otherwise indicated at the time of posting). In all cases, your use of the Service after the effective date of any modified Privacy Policy indicates your acknowledging that the modified Privacy Policy applies to your interactions with the Service and our business.",
  ),

  h2("How to contact us"),
  p(
    "If you have questions about our practices or if you would like to exercise any privacy related right that may be available to you, please contact us via one of the methods listed below.",
  ),
  bullets(`**Email**: ${EMAIL}`),

  h2("State privacy rights notice"),
  p(
    'Except as otherwise provided, this section applies to residents of U.S. states to the extent they have privacy laws applicable to us that grant their residents the rights described below (collectively the "**State Privacy Laws**").',
  ),
  p(
    "This section describes how we collect, use, and share Personal Information of residents of these states and the rights these users may have with respect to their Personal Information. Please note that not all rights listed below may be afforded to all users and that if you are not a resident of one of these states listed above, you may not be able to exercise these rights. In addition, **we may not be able to process your request if you do not provide us with sufficient detail to allow us to confirm your identity or understand and respond to it. To confirm your identity, we will ask you to send your request from, or confirm it from, the email address associated with your account.**",
  ),
  p(
    'For purposes of this section, the term "**Personal Information**" has the meaning given to "personal data", "personal information" or other similar terms and "**Sensitive Personal Information**" has the meaning given to "sensitive personal information," "sensitive data", or other similar terms in the State Privacy Laws, except that in neither case does such term include information exempted from the scope of the State Privacy Laws.',
  ),
  p(
    "**Your privacy rights.** The State Privacy Laws may provide residents with some or all of the rights listed below. However, these rights are not absolute and some State Privacy Laws do not provide these rights to their residents. Therefore, we may decline your request in certain cases as permitted by law.",
  ),
  p(
    "**Information.** You can request the following information about how we have collected and used your Personal Information:",
  ),
  bullets(
    "The categories of Personal Information that we have collected.",
    "The categories of sources from which we collected Personal Information.",
    "The business or commercial purpose for collecting and/or selling Personal Information.",
    "The categories of third parties with which we share Personal Information.",
    "The categories of Personal Information that we sold or disclosed for a business purpose.",
    "The categories of third parties to whom the Personal Information was sold or disclosed for a business purpose.",
  ),
  p(
    "**Access.** You can request a copy of the Personal Information that we have collected about you.",
  ),
  p("**Appeal.** You can appeal our denial of any request validly submitted."),
  p(
    "**Correction.** You can ask us to correct inaccurate Personal Information that we have collected about you.",
  ),
  p(
    "**Deletion.** You can ask us to delete the Personal Information that we have collected from you.",
  ),
  p("**Opt-out.**"),
  bullets(
    "**Opt-out of certain processing for targeted advertising purposes.** We do not process your personal information for targeted advertising purposes.",
    "**Opt-out of or appeal profiling/automated decision making.** We do not use your Personal Information to engage in profiling or to perform automated decision-making that results in significant financial impacts, significant impacts on housing, education, employment, health care, or criminal justice, or similarly significant impacts.",
    "**Opt-out of other sales of personal data.** We do not sell your Personal Information within the meaning of State Privacy Laws.",
  ),
  p(
    "**Consumers under 16.** We do not have actual knowledge that we collect, sell or share the personal information of consumers under 16 years of age.",
  ),
  p(
    "**Sensitive Personal Information.** While we process certain categories of Sensitive Personal Information as described in this Privacy Policy, such as the login credentials for your account, we do not process Sensitive Personal Information for the purpose of inferring characteristics about consumers under the CCPA.",
  ),
  p(
    "**Nondiscrimination.** You are entitled to exercise the rights described above free from discrimination as prohibited by the State Privacy Laws.",
  ),
  p(
    '**Exercising your right to opt-out of the "sale" or "sharing" of your Personal Information.** We do not sell your Personal Information or "share" it for cross-context behavioral advertising, as the State Privacy Laws define those terms, so there is nothing to opt out of. If that ever changes, we will update this Privacy Policy first, offer a way to opt out, and honor Global Privacy Control ("GPC") signals as valid opt-out requests, as required by applicable law.',
  ),
  p(
    `**Exercising other state privacy rights.** You may submit requests to exercise any of the other state privacy rights listed above via email to ${EMAIL}.`,
  ),
  p(
    "**Verification of Identity; Authorized agents.** We may need to verify your identity in order to process your information, access, appeal, correction, or deletion requests and reserve the right to confirm your residency. To verify your identity, we may require government identification, a declaration under penalty of perjury, or other information, where permitted by law.",
  ),
  p(
    "Under some State Privacy Laws, you may enable an authorized agent to make a request on your behalf. However, we may need to verify your authorized agent's identity and authority to act on your behalf. We may require a copy of a valid power of attorney given to your authorized agent pursuant to applicable law. If you have not provided your agent with such a power of attorney, we may ask you to take additional steps permitted by law to verify that your request is authorized, such as by providing your agent with written and signed permission to exercise your State Privacy Laws rights on your behalf, the information we request to verify your identity, and confirmation that you have given the authorized agent permission to submit the request.",
  ),
  p(
    "**Information practices.** The following describes our practices currently and during the past 12 months:",
  ),
  bullets(
    "**Sources and purposes.** We collect all categories of personal information from the sources and use them for the business/commercial purposes described above in the Privacy Policy.",
    "**Retention.** The criteria for deciding how long to retain personal information is generally based on whether such period is sufficient to fulfill the purposes for which we collected it as described in this notice, including complying with our legal obligations.",
    "**Deidentification.** We do not attempt to reidentify deidentified information derived from personal information, except for the purpose of testing whether our deidentification processes comply with applicable law.",
  ),
  p(
    '**Personal information that we collect, use and disclose.** We have summarized the Personal Information we collect, the purposes for which we collect it and the third parties to whom we may disclose it by reference below to both the categories defined in the "[Personal information we collect](#personal-information-we-collect)" section of this Privacy Policy above and the categories of Personal Information specified in the CCPA (Cal. Civ. Code §1798.140). This chart describes our practices currently and during the 12 months preceding the effective date of this Privacy Policy. Information you voluntarily provide to us, such as in free-form webforms, may contain other categories of personal information not described below.',
  ),
  table(
    [
      'Personal Information ("PI") we collect',
      "CCPA statutory category",
      "Purposes",
      'Categories of third parties to whom we "disclose" PI for a business purpose',
      'Categories of third parties to whom we "sell" or "share" PI',
    ],
    [
      [
        "Contact data",
        "Identifiers; California Customer Records (Cal. Civ. Code §1798.80(e))",
        PURPOSES,
        `Service providers (hosting, database, email delivery and AI); third parties you designate, such as the agents and apps you give access; ${ADVISORS_AUTHORITIES_TRANSFEREES}`,
        "None",
      ],
      [
        "Profile data",
        "Sensitive personal information (account log-in credentials)",
        PURPOSES,
        `Service providers (hosting and database); ${ADVISORS_AUTHORITIES_TRANSFEREES}`,
        "None",
      ],
      [
        "Communications data",
        "Identifiers; California Customer Records (Cal. Civ. Code §1798.80(e))",
        PURPOSES,
        `Service providers (information technology); ${ADVISORS_AUTHORITIES_TRANSFEREES}`,
        "None",
      ],
      [
        "User-generated content and input data",
        "Identifiers; Professional or employment-related information; other categories, depending on what the content contains",
        PURPOSES,
        CONTENT_RECIPIENTS,
        "None",
      ],
      [
        "Credentials for other services",
        "Sensitive personal information (account log-in credentials)",
        PURPOSES,
        `Service providers (hosting and database; AI, for connection details the agent reads and any credential given to it in chat); the services the credentials are for; ${ADVISORS_AUTHORITIES_TRANSFEREES}`,
        "None",
      ],
      [
        "Data from third-party services (GitHub sign-in)",
        "Identifiers; California Customer Records (Cal. Civ. Code §1798.80(e)); Audio, electronic, visual or similar information (your profile picture); Sensitive personal information (account log-in credentials)",
        PURPOSES,
        `Service providers (hosting and database; email delivery and AI, for your name and email address); ${ADVISORS_AUTHORITIES_TRANSFEREES}`,
        "None",
      ],
      [
        "Device data",
        "Identifiers; Internet or other electronic network activity information",
        PURPOSES,
        `Service providers (hosting and database); ${ADVISORS_AUTHORITIES_TRANSFEREES}`,
        "None",
      ],
      [
        "Data about others",
        "Identifiers; Professional or employment-related information; other categories, depending on what your records and the public pages contain",
        PURPOSES,
        CONTENT_RECIPIENTS,
        "None",
      ],
    ],
  ),
  p("**Additional information for California residents.**"),
  p(
    `**Shine the light law.** Under California's Shine the Light law (California Civil Code Section 1798.83), California residents may ask companies with whom they have formed a business relationship primarily for personal, family or household purposes to provide the names of third parties to which they have disclosed certain personal information (as defined under the Shine the Light law) during the preceding calendar year for their own direct marketing purposes, and the categories of personal information disclosed. We do not disclose personal information to third parties for their own direct marketing purposes. You may send us requests for this information to ${EMAIL}. In your request, you must include the statement "Shine the Light Request," and provide your first and last name and mailing address and certify that you are a California resident. We reserve the right to require additional information to confirm your identity and California residency. Please note that we will not accept requests via telephone, mail, or facsimile, and we are not responsible for notices that are not labeled or sent properly, or that do not have complete information.`,
  ),
  p(
    `**Additional information for Nevada residents.** Nevada residents have the right to opt-out of the sale of certain personal information for monetary consideration. While we do not currently engage in such sales, if you are a Nevada resident and would like to make a request to opt out of any potential future sales, please email ${EMAIL}.`,
  ),
  p(
    "**Contact Us.** If you have questions or concerns about our privacy policies or information practices, please contact us using the contact details set forth in the [How to contact us](#how-to-contact-us) section above.",
  ),

  h2("Notice to European users"),
  h3("General"),
  p(
    '**Where this Notice to European users applies.** The information provided in this "Notice to European users" section applies only to individuals in the United Kingdom and the European Economic Area (i.e., "Europe" as defined at the top of this Privacy Policy).',
  ),
  p(
    '**Personal information.** References to "personal information" in this Privacy Policy should be understood to include a reference to "personal data" (as defined in the GDPR) – i.e., information about individuals from which they are either directly identified or can be identified.',
  ),
  p(
    `**Controller.** Kaiyu Hsu, who provides ${NAME}, is the controller in respect of the processing of your personal information covered by this Privacy Policy for purposes of European data protection legislation (i.e., the EU GDPR and the so-called 'UK GDPR' (as and where applicable, the "**GDPR**")). See the '[How to contact us](#how-to-contact-us)' section above for our contact details.`,
  ),
  h3("Our legal bases for processing"),
  p(
    'In respect of each of the purposes for which we use your personal information, the GDPR requires us to ensure that we have a "legal basis" for that use.',
  ),
  p(
    "Our legal bases for processing your personal information described in this Privacy Policy are listed below.",
  ),
  bullets(
    'Where we need to perform a contract we are about to enter into or have entered into with you ("**Contractual Necessity**").',
    'Where it is necessary for our legitimate interests and your interests and fundamental rights do not override those interests ("**Legitimate Interests**"). More detail about the specific legitimate interests pursued in respect of each Purpose we use your personal information for is set out in the table below.',
    'Where we need to comply with a legal or regulatory obligation ("**Compliance with Law**").',
    'Where we have your specific consent to carry out the processing for the Purpose in question ("**Consent**").',
  ),
  p(
    "We have set out below, in a table format, the legal bases we rely on in respect of the relevant Purposes for which we use your personal information – for more information on these Purposes and the data types involved, see '[How we use your personal information](#how-we-use-your-personal-information)'.",
  ),
  table(
    ["Purpose", "Categories of personal information involved", "Legal basis"],
    [
      [
        "Service delivery and operations",
        "Contact data; Profile data; Communications data; User-generated content and input data; Credentials for other services; Data from third-party services (GitHub sign-in); Device data; Data about others",
        "Contractual Necessity. For data about others, Legitimate Interests: our users have a legitimate interest in managing their business relationships and in finding and checking information that is publicly available on the web.",
      ],
      [
        "Security",
        "Contact data; Device data",
        "Compliance with Law. Legitimate Interests. We have a legitimate interest in ensuring the ongoing security and proper operation of our Service and associated IT services, systems, and networks.",
      ],
      [
        "Compliance and protection",
        "Any and all data types relevant in the circumstances",
        "Compliance with Law. Legitimate Interests. Where Compliance with Law is not applicable, we and any relevant third parties have a legitimate interest in participating in, supporting, and following legal process and requests, including through co-operation with authorities. We and any relevant third parties may also have a legitimate interest of ensuring the protection, maintenance, and enforcement of our and their rights, property, and/or safety.",
      ],
      [
        "Data sharing in the context of corporate events",
        "Any and all data types relevant in the circumstances",
        "Legitimate Interests. We and any relevant third parties have a legitimate interest in providing information to relevant third parties who are involved in an actual or prospective corporate event (including to enable them to investigate – and, where relevant, to continue to operate – all or relevant part(s) of our operations). However, we would always look to take steps to minimize the amount and sensitivity of any personal information shared in these contexts where possible and appropriate.",
      ],
      [
        "To create aggregated, de-identified and/or anonymized data",
        "Any and all data types relevant in the circumstances",
        "Legitimate Interests. We have a legitimate interest, and believe it is also in your interests, that we are able to take steps to ensure that the Service operates as intended.",
      ],
      [
        "Further uses",
        "Any and all data types relevant in the circumstances",
        "The original legal basis relied upon, if the relevant further use is compatible with the initial purpose for which the personal information was collected. Consent, if the relevant further use is not compatible with the initial purpose for which the personal information was collected.",
      ],
    ],
  ),
  h3("Retention"),
  p(
    "We retain personal information for as long as necessary to fulfil the purposes for which we collected it, including for the purposes of satisfying any legal, accounting, or reporting requirements, establishing or defending legal claims, or for Compliance and protection purposes.",
  ),
  p(
    "To determine the appropriate retention period for personal information, we consider the amount, nature, and sensitivity of the personal information, the potential risk of harm from unauthorized use or disclosure of your personal information, the purposes for which we process your personal information and whether we can achieve those purposes through other means, and the applicable legal requirements.",
  ),
  p(
    "When we no longer require the personal information we have collected about you, we will either delete or anonymize it or, if this is not possible (for example, because your personal information has been stored in backup archives), then we will securely store your personal information and isolate it from any further processing until deletion is possible. If we anonymize your personal information (so that it can no longer be associated with you), we may use this information indefinitely without further notice to you.",
  ),
  h3("Other info"),
  p(
    "**No sensitive personal information.** The Service does not ask for sensitive personal information (e.g., social security numbers, information related to racial or ethnic origin, political opinions, religion or other beliefs, health, biometrics or genetic characteristics, criminal background or trade union membership). If you choose to include sensitive personal information in the records, prompts or messages you submit, you consent to our processing it in accordance with this Privacy Policy solely to provide the Service to you. If you do not consent, do not include it.",
  ),
  p(
    "**No Automated Decision-Making and Profiling.** As part of the Service, we do not engage in automated decision-making and/or profiling, which produces legal or similarly significant effects.",
  ),
  h3("Your rights"),
  p(
    "**General.** European data protection laws give you certain rights regarding your personal information. If you are located in Europe, you may ask us to take the following actions in relation to your personal information that we hold:",
  ),
  bullets(
    "**Access.** Provide you with information about our processing of your personal information and give you access to your personal information.",
    "**Correct.** Update or correct inaccuracies in your personal information.",
    "**Delete.** Delete your personal information where there is no good reason for us continuing to process it – you also have the right to ask us to delete or remove your personal information where you have exercised your right to object to processing (see below).",
    "**Transfer.** Transfer a machine-readable copy of your personal information to you or a third party of your choice.",
    "**Restrict.** Restrict the processing of your personal information, for example if you want us to establish its accuracy or the reason for processing it.",
    "**Object.** Object to our processing of your personal information where we are relying on Legitimate Interests – you also have the right to object where we are processing your personal information for direct marketing purposes.",
    "**Withdraw Consent.** When we use your personal information based on your consent, you have the right to withdraw that consent at any time.",
  ),
  p(
    `**Exercising These Rights.** You may submit these requests by email to ${EMAIL}. We may request specific information from you to help us confirm your identity and process your request. Whether or not we are required to fulfill any request you make will depend on a number of factors (e.g., why and how we are processing your personal information), if we reject any request you may make (whether in whole or in part) we will let you know our grounds for doing so at the time, subject to any legal restrictions.`,
  ),
  p(
    "**Your Right to Lodge a Complaint with your Supervisory Authority.** In addition to your rights outlined above, if you are not satisfied with our response to a request you make, or how we process your personal information, you can make a complaint to the data protection regulator in your habitual place of residence.",
  ),
  p(
    "For users in the European Economic Area – the contact information for the data protection regulator in your place of residence can be found here: [https://www.edpb.europa.eu/about-edpb/our-members_en](https://www.edpb.europa.eu/about-edpb/our-members_en)",
  ),
  p("For users in the UK – the contact information for the UK data protection regulator is below:"),
  p(
    "The Information Commissioner's Office, Water Lane, Wycliffe House, Wilmslow – Cheshire SK9 5AF, Tel. +44 303 123 1113, Website: [https://ico.org.uk/make-a-complaint/](https://ico.org.uk/make-a-complaint/)",
  ),
  h3("Data Processing outside Europe"),
  p(
    "We are based in the U.S. and many of our service providers, advisers or other recipients of data are also based in the U.S. This means that, if you use the Service, your personal information will necessarily be accessed and processed in the U.S. It may also be provided to recipients in other countries outside Europe.",
  ),
  p(
    "It is important to note that the U.S. is not the subject of a general 'adequacy decision' under the GDPR – the EU-U.S. Data Privacy Framework and its UK Extension cover only organizations certified under them, and we are not certified. Basically, this means that the U.S. legal regime is not considered by relevant European bodies to provide an adequate level of protection for personal information transferred to us, which is equivalent to that provided by relevant European laws.",
  ),
  p(
    "Where we share your personal information with third parties who are based outside Europe, we try to ensure a similar degree of protection is afforded to it by making sure one of the following mechanisms is implemented:",
  ),
  bullets(
    "**Transfers to territories with an adequacy decision.** We may transfer your personal information to countries or territories whose laws have been deemed to provide an adequate level of protection for personal information by the European Commission or UK Government (as and where applicable) (from time to time).",
    "**Transfers to territories without an adequacy decision.** We may transfer your personal information to countries or territories whose laws have not been deemed to provide such an adequate level of protection (e.g., the U.S., see above). However, in these cases: we may use specific appropriate safeguards, which are designed to give personal information effectively the same protection it has in Europe – for example, standard-form contracts approved by relevant authorities for this purpose; or, in limited circumstances, we may rely on an exception, or 'derogation', which permits us to transfer your personal information to such country despite the absence of an 'adequacy decision' or 'appropriate safeguards' – for example, reliance on your explicit consent to that transfer.",
  ),
  p(
    `You may contact us if you want further information on the specific mechanism used by us when transferring your personal information out of Europe. You may have the right to receive a copy of the appropriate safeguards under which your personal information is transferred by contacting us at ${EMAIL}.`,
  ),
];

export const privacyPage: ProsePage = {
  blocks: [
    p(
      "**California Notice at Collection/State Privacy Rights Notice**: See the [State privacy rights notice](#state-privacy-rights-notice) section below for important information about your rights under applicable state privacy laws.",
    ),
    p(
      `Kaiyu Hsu ("**${NAME}**," "**we**," "**us**" or "**our**") provides ${NAME}, a customer relationship management (CRM) service whose records live in a database you connect, with AI features and an API for your own agents. This Privacy Policy describes how ${NAME} processes personal information that we collect through our digital or online properties or services that link to this Privacy Policy (including, as applicable, our website at dataembed.com and the JSON and MCP APIs it serves) and the other activities described in this Privacy Policy (collectively, the "**Service**").`,
    ),
    p(
      '**Notice to European users**: Please see the [Notice to European users](#notice-to-european-users) section below for additional information for individuals located in the European Economic Area or United Kingdom (which we refer to as "**Europe**", and "**European**" should be understood accordingly).',
    ),
    p("**Index**"),
    sectionIndex(privacySections),
    ...privacySections,
    divider,
    p(GENERAL_LEGAL_CREDIT),
  ],
  dateline: `Effective as of ${REVISED}.`,
  description: `What ${NAME} collects, why, and where your data goes.`,
  heading: "Privacy Policy",
  path: "/privacy",
  schemaType: "WebPage",
  title: "Privacy Policy",
};

export const termsPage: ProsePage = {
  blocks: [
    p(
      `**Version 4.0 changes these Terms materially.** It took effect on ${REVISED}, as the Site changed: accounts are invite-only (Section 1.1); the Site's AI runs on Anthropic's Claude Managed Agents, and the Site may offer a sample database (Section 2.7); and the Site's agent, like the agents and apps you connect, makes changes that can be undone at once, while changes that cannot be undone wait for a person's approval (Section 6). Our [Privacy Policy](/privacy) changed the same day. If you keep using the Site after that date, you accept version 4.0; if you do not agree, stop using the Site and email ${EMAIL} to close your account.`,
    ),
    p(
      `The website located at dataembed.com, together with the JSON and MCP APIs it serves (collectively, the "**Site**"), is owned and operated by Kaiyu Hsu ("**${NAME}**," "**us**," "**our**," or "**we**"). Certain features of the Site may be subject to additional guidelines or rules posted on the Site, which are incorporated by reference into these Terms.`,
    ),
    p(
      'These Terms of Use ("**Terms**") govern your use of the Site. By accessing or using the Site, or by clicking "I agree" (or a similar button or checkbox) when that option is presented to you, you agree to these Terms on behalf of yourself or the entity you represent, and you confirm that you have the authority to do so. You must be at least 18 years old to use the Site. If you do not agree to these Terms, please do not use the Site.',
    ),
    p(
      "**IMPORTANT – PLEASE READ SECTION 11 CAREFULLY.** It contains an agreement to resolve disputes through binding individual arbitration instead of in court, and includes a waiver of class action rights and jury trial rights. You have 30 days to opt out of the arbitration agreement, as further described in Section 11.",
    ),

    h2("1. Accounts"),
    p(
      `1.1 **Creating an Account.** Some features of the Site require an account. Accounts are invite-only for now: you can join the waitlist, and you can register once we let your email address in or a workspace invites it. We decide whom to let in from the waitlist, and when, at our discretion. When you register, you agree to provide accurate and complete information and to keep that information current. You can delete your account at any time by emailing ${EMAIL} from the address on your account. We may suspend or terminate your account as described in Section 8.`,
    ),
    p(
      "1.2 **Account Security.** You are responsible for keeping your login credentials and your workspace API keys confidential and for all activity that occurs under your account, including activity of the Site's agent acting for you, of the agents and scripts you give an API key and of the apps you connect over OAuth. If you believe your account has been accessed without your authorization, please notify us immediately. We are not liable for any losses resulting from your failure to keep your credentials secure.",
    ),

    h2("2. Access to the Site"),
    p(
      "2.1 **License.** Subject to these Terms, we grant you a limited, non-exclusive, non-transferable, revocable license to access and use the Site for your own personal or internal business purposes.",
    ),
    p(
      "2.2 **Restrictions.** You may not: (i) license, sell, rent, lease, transfer, assign, distribute, or commercially exploit the Site or any content on it; (ii) modify, create derivative works from, disassemble, reverse-compile, or reverse-engineer any part of the Site; (iii) access the Site in order to build a similar or competing product or service; or (iv) copy, reproduce, distribute, republish, download, display, post, or transmit any part of the Site except as expressly permitted by these Terms. All copyright and proprietary notices on the Site must be kept intact on any copies you are permitted to make. Nothing in this Section 2 or Section 10.7 narrows any license that comes with source code we make available.",
    ),
    p(
      "2.3 **Changes to the Site.** We may modify, suspend, or discontinue the Site (or any part of it) at any time, with or without notice. We are not liable to you or any third party for any such modification, suspension, or discontinuation.",
    ),
    p(
      "2.4 **No Support Obligation.** We have no obligation to provide you with support or maintenance for the Site.",
    ),
    p(
      `2.5 **Ownership.** Except for Your Content, all intellectual property rights in the Site and its content – including copyrights, patents, trademarks, and trade secrets – belong to ${NAME} or its suppliers. These Terms do not transfer any ownership rights to you, except for the limited access rights in Section 2.1. All rights not expressly granted are reserved.`,
    ),
    p(
      "2.6 **Feedback.** If you share feedback or suggestions about the Site with us, you grant us a perpetual, irrevocable, worldwide, non-exclusive, fully-paid, royalty-free license to use that feedback freely, in any manner and for any purpose, without attribution. Please do not submit any feedback that you consider proprietary or confidential.",
    ),
    p(
      "2.7 **Your Content.** The Site is a CRM: it shows and changes the records in the databases you connect to it, stores your workspace's configuration and activity log, and computes and finds data with AI and web search through Anthropic's Claude Managed Agents. You own your workspace's content, including the records, views, layouts, plugins, prompts and messages you submit, the data in the databases you connect, and the values the Site computes or finds for you (\"**Your Content**\"), but the web pages the Site cites, and any passages quoted from them, remain the property of their owners. You grant us a non-exclusive, worldwide, royalty-free license to host, store, copy, process and display Your Content, and to send it to Anthropic and the other service providers described in our Privacy Policy, solely to operate the Site and provide it to you. You are responsible for Your Content and for how you use it, including for having a lawful basis to process personal information about others, and you represent that you have all rights needed to submit it, to connect the databases you connect, and to use the Site as you do. Section 2.2 does not restrict your use of Your Content, including data you take out of the Site through the API. Where the Site offers a sample database, it is a database we host for your workspace, seeded with fictional example data for trying the Site, and what you add to it is Your Content. It is deleted when you disconnect it or delete your workspace, and we may discontinue it under Section 2.3, so keep nothing in it that you cannot afford to lose.",
    ),
    p(
      "2.8 **Acceptable Use.** You may not: (i) circumvent, or attempt to circumvent, the Site's rate limits or access controls; (ii) put abusive load on the Site, or use it to put abusive load on a database or website; (iii) connect a database you are not authorized to use; or (iv) use the Site for anything illegal. We may suspend accounts or block traffic that violates this Section 2.8.",
    ),

    h2("3. Privacy"),
    p(
      "Your use of the Site is also governed by our Privacy Policy, which is available at [dataembed.com/privacy](/privacy) and is incorporated into these Terms by reference. The Privacy Policy describes the types of personal data and other information we collect from you or your device, how we use that information, and the circumstances under which we may share it with third parties.",
    ),
    p(
      `3.1 **Processing of Personal Data.** By using the Site, you acknowledge that you have read and understand our Privacy Policy and that ${NAME} will process your personal data and other information in accordance with the Privacy Policy. If there is a conflict between these Terms and the Privacy Policy with respect to the collection, use, or processing of your personal data, the Privacy Policy will control.`,
    ),
    p(
      "3.2 **Cookies and Browser Storage.** The Site uses essential cookies and your browser's local storage, and no web beacons, pixels, analytics or advertising technologies. For details on what the Site uses, what information it keeps, and how you can manage your preferences, please refer to the [Tracking & Other Technologies](/privacy#tracking--other-technologies) section of our Privacy Policy.",
    ),

    h2("4. Indemnification"),
    p(
      `You agree to defend, indemnify, and hold harmless ${NAME} and its officers, employees, and agents from any claims and reasonable costs or attorneys' fees arising out of (i) your use of the Site, (ii) your violation of these Terms, or (iii) your violation of any applicable law or regulation. We may assume control of the defense of any such claim at your expense, and you agree to cooperate with our defense. You agree not to settle any such claim without our prior written consent. We will make reasonable efforts to notify you promptly of any claim we become aware of.`,
    ),

    h2("5. Third-Party Services & Other Users"),
    p(
      '5.1 **Third-Party Services.** The Site may include links to or integrations with third-party websites or services (collectively, "**Third-Party Services**"). We do not control, endorse, or take responsibility for any Third-Party Services. You use all Third-Party Services at your own risk, and you acknowledge and agree that the applicable third party\'s own terms and privacy practices will apply to such use.',
    ),
    p(
      "5.2 **Other Users.** Your interactions with other users of the Site are solely between you and those users. We are not responsible for any loss or harm resulting from those interactions, and we reserve the right, but have no obligation, to get involved in disputes between users.",
    ),
    p(
      `5.3 **Release.** To the fullest extent permitted by law, you release ${NAME} and its officers, employees, agents, successors, and assigns from all claims, demands, and damages of any kind arising out of or related to the Site, other users, or Third-Party Services. If you are a California resident, you waive California Civil Code Section 1542, which provides: "A general release does not extend to claims which the creditor or releasing party does not know or suspect to exist in his or her favor at the time of executing the release, which if known by him or her must have materially affected his or her settlement with the debtor or released party."`,
    ),

    h2("6. Disclaimers"),
    p(
      `THE SITE IS PROVIDED "AS IS" AND "AS AVAILABLE." TO THE FULLEST EXTENT PERMITTED BY LAW, ${NAME_CAPS} AND ITS SUPPLIERS DISCLAIM ALL WARRANTIES, EXPRESS OR IMPLIED, INCLUDING WARRANTIES OF MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE, TITLE, AND NON-INFRINGEMENT. WE DO NOT WARRANT THAT THE SITE WILL BE UNINTERRUPTED, ERROR-FREE, SECURE, OR FREE OF VIRUSES OR HARMFUL CODE. WHERE APPLICABLE LAW REQUIRES WARRANTIES, THEY ARE LIMITED TO 90 DAYS FROM YOUR FIRST USE.`,
    ),
    p(
      "VALUES COMPUTED BY AI, RECORDS FOUND ON THE WEB AND THE AGENT'S ANSWERS COME FROM AI MODELS AND THIRD-PARTY WEB PAGES, AND MAY BE INCOMPLETE, OUT OF DATE OR WRONG: CHECK THEIR SOURCES BEFORE RELYING ON THEM. THE SITE'S AGENT AND THE AGENTS AND APPS YOU CONNECT MAKE CHANGES THAT CAN BE UNDONE AT ONCE, WITHIN THE ACCESS YOU GIVE THEM: REVIEW THEM IN THE ACTIVITY LOG. UNDO IS BEST EFFORT: IT WRITES BACK THE VALUES A CHANGE REPLACED, ONLY WHERE THE ACTIVITY LOG RECORDED THE CHANGE, AND IT IS REFUSED WHEN A VALUE HAS CHANGED SINCE; IT CANNOT REMOVE A CREATED RECORD OR RESTORE A DELETED ONE, AND A CHANGE CAN NO LONGER BE UNDONE ONCE ITS VALUES ARE CLEARED, 90 DAYS AFTER IT WAS MADE. CHANGES THAT CANNOT BE UNDONE, SUCH AS DELETING RECORDS, FIELDS OR DATA SOURCES AND CHANGING A SCHEMA, WAIT FOR A PERSON'S APPROVAL WHEN AN AGENT OR APP ASKS FOR THEM: REVIEW EACH ONE BEFORE YOU APPROVE IT. CHANGES MADE THROUGH THE SITE TO A DATABASE YOU CONNECT ARE MADE IN THAT DATABASE; KEEP YOUR OWN BACKUPS. WE DO NOT GUARANTEE UPTIME OR THAT YOUR CONTENT WILL NEVER BE LOST, SO USE THE API TO KEEP YOUR OWN COPY OF ANYTHING YOU CANNOT AFFORD TO LOSE.",
    ),

    h2("7. Limitation of Liability"),
    p(
      `TO THE MAXIMUM EXTENT PERMITTED BY LAW: (A) ${NAME_CAPS} AND ITS SUPPLIERS WILL NOT BE LIABLE FOR ANY LOST PROFITS, LOST DATA, COSTS OF SUBSTITUTE PRODUCTS, OR ANY INDIRECT, CONSEQUENTIAL, INCIDENTAL, SPECIAL, EXEMPLARY, OR PUNITIVE DAMAGES ARISING FROM OR RELATED TO THESE TERMS OR YOUR USE OF (OR INABILITY TO USE) THE SITE; AND (B) OUR TOTAL LIABILITY TO YOU FOR ANY CLAIM ARISING UNDER THESE TERMS IS CAPPED AT THE GREATER OF (i) $50 USD AND (ii) THE AMOUNT PAID TO ${NAME_CAPS} BY YOU UNDER THESE TERMS IN THE SIX MONTHS PRIOR TO THE INCIDENT GIVING RISE TO THE CLAIM. THE EXISTENCE OF MULTIPLE CLAIMS DOES NOT INCREASE THIS CAP.`,
    ),

    h2("8. Term and Termination"),
    p(
      "These Terms remain in effect while you use the Site. We may suspend or terminate your access (including suspending access to or deleting your account) at any time and for any reason, including if we believe you have violated these Terms. We are not liable to you for any such termination. Upon termination, Sections 2.2 through 2.7 and Sections 3 through 11 will survive.",
    ),

    h2("9. State-Specific Legal Notices"),
    p(
      "The provisions in this Section 9 apply only to users to the extent such users are subject to the laws of the applicable states identified below. If a provision in this section conflicts with another provision of these Terms, the state-specific provision controls for users subject to that state's laws.",
    ),
    p(
      `9.1 **California.** If you are a California resident, you may report complaints to the Complaint Assistance Unit of the Division of Consumer Services of the California Department of Consumer Affairs, at 1625 N. Market Blvd. Suite N112, Sacramento, CA 95834, or by phone at (800) 952-5210. Under California Civil Code Section 1789.3, California users of the Site are entitled to the following specific consumer rights notice: The provider of the Site is Kaiyu Hsu. To file a complaint regarding the Site, or to receive further information regarding use of the Site, contact us at ${EMAIL}. You may also contact the Complaint Assistance Unit at the address and phone number above. If you are a California resident, you may have additional rights under the California Consumer Privacy Act (as amended by the California Privacy Rights Act), including the right to know what personal information we collect, the right to delete your personal information, the right to correct inaccurate personal information, and the right to opt out of the sale or sharing of your personal information. For details on how to exercise these rights, please see our Privacy Policy at [dataembed.com/privacy](/privacy).`,
    ),
    p(
      "9.2 **Colorado.** If you are a Colorado resident, you may have additional rights under the Colorado Privacy Act (CPA), including the right to opt out of the processing of your personal data for purposes of targeted advertising, the sale of personal data, and certain profiling. For details, please see our Privacy Policy.",
    ),
    p(
      "9.3 **Connecticut.** If you are a Connecticut resident, you may have additional rights under the Connecticut Data Privacy Act (CTDPA), including rights of access, correction, deletion, and data portability, as well as the right to opt out of the sale of personal data, targeted advertising, and profiling. For details, please see our Privacy Policy.",
    ),
    p(
      "9.4 **Virginia.** If you are a Virginia resident, you may have additional rights under the Virginia Consumer Data Protection Act (VCDPA), including the right to access, correct, delete, and obtain a copy of your personal data, and the right to opt out of the processing of your personal data for targeted advertising, sale, or profiling. For details, please see our Privacy Policy.",
    ),
    p(
      `9.5 **Nevada.** If you are a Nevada resident, you have the right under Nevada Revised Statutes Chapter 603A to direct us not to sell certain information we have collected or will collect about you. To exercise this right, please contact us at ${EMAIL}.`,
    ),
    p(
      "9.6 **Other States.** If you are a resident of another U.S. state with a comprehensive consumer privacy law, such as Texas, Oregon, Montana, Utah, Iowa, Indiana or Tennessee, you may have similar rights under that law. For details, please see our Privacy Policy.",
    ),

    h2("10. General"),
    p(
      '10.1 **Changes to Terms.** We may update these Terms from time to time. If we make material changes, we may notify you by email (at the address on file) or by a prominent notice on the Site. Each update is posted on this page with a new "Last revised" date. Your continued use of the Site after notice of changes means you accept the updated Terms.',
    ),
    p(
      `10.2 **Governing Law.** These Terms and any dispute arising out of or related to these Terms or the Site will be governed by and construed in accordance with the laws of the State of California, without regard to its conflict-of-law principles. For any claim or dispute not subject to the arbitration provisions in Section 11, you and ${NAME} irrevocably consent to the exclusive jurisdiction and venue of the state and federal courts located in San Francisco County, California. Notwithstanding the foregoing: (a) either party may bring an action in any court of competent jurisdiction for injunctive or other equitable relief to protect its intellectual property rights (including patents, copyrights, trademarks, and trade secrets); and (b) either party may bring an individual action in small claims court for claims within that court's jurisdictional limits.`,
    ),
    p(
      "10.3 **Export.** You agree not to export, re-export, or transfer any technical data or products acquired from the Site in violation of U.S. export control laws or applicable regulations in other countries.",
    ),
    p(
      "10.4 **Electronic Communications.** By using the Site, you consent to receiving communications from us electronically (by email or notices posted on the Site). These electronic communications satisfy any legal requirement for written notice.",
    ),
    p(
      `10.5 **Accessibility.** ${NAME} is committed to making the Site accessible to all users, including individuals with disabilities. We endeavor to conform to the Web Content Accessibility Guidelines (WCAG) 2.1, Level AA, as published by the World Wide Web Consortium (W3C). If you experience any difficulty accessing or navigating the Site, or if you have suggestions for improving accessibility, please contact us at ${EMAIL}. We will make reasonable efforts to address accessibility concerns promptly.`,
    ),
    p(
      `10.6 **Entire Agreement.** These Terms (together with the Privacy Policy and any other policies or guidelines referenced herein) are the entire agreement between you and ${NAME} regarding your use of the Site. If any provision of these Terms is found to be invalid or unenforceable, it will be modified to the minimum extent necessary to be valid, and the remaining provisions will continue in effect. Our failure to enforce any provision is not a waiver of that provision. The word "including" means "including without limitation." You may not assign these Terms without our prior written consent; we may assign them freely. These Terms bind any permitted assignees.`,
    ),
    p(
      `10.7 **Copyright/Trademark.** Copyright © 2026 Kaiyu Hsu. All rights reserved. All trademarks, logos, and service marks displayed on the Site are owned by ${NAME} or third parties. You may not use any of them without prior written consent from the owner.`,
    ),
    p(`10.8 **Contact Information:** ${EMAIL}`),

    h2("11. Dispute Resolution"),
    p(
      "**Please read this section carefully. It affects your legal rights, including your right to sue in court and your right to a jury trial.**",
    ),
    p(
      `11.1 **Applicability.** Except as described below, you and ${NAME} agree to resolve all disputes arising out of or relating to the Site, its services, or these Terms through binding individual arbitration – not in court. Exceptions include: (i) claims that qualify for small claims court, brought on an individual basis; and (ii) requests for equitable relief related to intellectual property (such as trademarks, trade secrets, or copyrights). This arbitration agreement applies to all claims, including those that arose before you agreed to these Terms.`,
    ),
    p(
      `11.2 **Try to Resolve First.** Before starting arbitration, the parties agree to try to resolve the dispute informally. The party raising the dispute must send written notice (an "**Informal Notice**") to the other party. Within 45 days of receiving that Informal Notice, the parties will meet by phone or video in good faith to try to work things out. Our notice address is ${EMAIL}. If the informal dispute resolution process doesn't resolve the dispute within 60 days, either party may start arbitration.`,
    ),
    p(
      "11.3 **Arbitration Rules.** Arbitrations will be administered by JAMS (www.jamsadr.com). Claims under $250,000 (excluding fees and interest) will use JAMS' Streamlined Arbitration Rules; larger claims will use JAMS' Comprehensive Arbitration Rules. Unless the parties agree otherwise, arbitration will be conducted in the county where you live. All arbitration materials and documents are confidential.",
    ),
    p(
      "11.4 **Arbitration Request.** The arbitration request must include: (i) your contact information and the email address of your account (if applicable); (ii) a description of the claims and supporting facts; (iii) the relief you're seeking and a good-faith damages estimate; (iv) confirmation that you completed the informal resolution process; and (v) proof of any required filing fee payment.",
    ),
    p(
      "11.5 **Authority of Arbitrator.** The arbitrator has authority to resolve all arbitrable disputes, including questions about the scope and enforceability of this arbitration agreement – except that courts (not arbitrators) will decide: (i) challenges to the class action waiver below; (ii) disputes about arbitration fees; (iii) whether a condition precedent to arbitration has been satisfied; and (iv) which version of this agreement applies. The arbitrator may award the same relief as a court, but on an individual basis only. The arbitrator's award is final and binding, and judgment may be entered in any court with jurisdiction.",
    ),
    p(
      `11.6 **Waiver of Jury Trial.** BY AGREEING TO ARBITRATION, YOU AND ${NAME_CAPS} WAIVE THE RIGHT TO A TRIAL BY JUDGE OR JURY FOR ALL COVERED CLAIMS.`,
    ),
    p(
      `11.7 **Waiver of Class Actions.** ALL DISPUTES MUST BE BROUGHT ON AN INDIVIDUAL BASIS. NEITHER YOU NOR ${NAME_CAPS} MAY BRING CLAIMS AS A PLAINTIFF OR CLASS MEMBER IN ANY CLASS, REPRESENTATIVE, OR COLLECTIVE PROCEEDING. The arbitrator may only award relief on an individual basis. If a court finds this class action waiver unenforceable as to a specific claim, that claim may be litigated in state or federal court in San Francisco County, California; all other claims remain subject to arbitration.`,
    ),
    p(
      "11.8 **Attorneys' Fees.** Each party bears its own attorneys' fees unless the arbitrator finds a claim was frivolous or brought for an improper purpose.",
    ),
    p(
      `11.9 **Batch Arbitration.** If 100 or more substantially similar arbitration demands are filed against ${NAME} within a 30-day period by the same law firm or coordinated group, JAMS will batch them into groups of 100 and appoint one arbitrator per batch, with one set of fees per batch.`,
    ),
    p(
      `11.10 **Opt-Out.** You may opt out of this arbitration agreement within 30 days of first accepting these Terms by sending written notice to ${EMAIL}. Your notice must include your name, the email address you use with the Site, and a clear statement that you wish to opt out. Opting out does not affect any other part of these Terms.`,
    ),
    p(
      "11.11 **Severability.** If any part of this arbitration agreement is found invalid, it will be modified to the minimum extent necessary to make it enforceable; the rest of the agreement remains in effect.",
    ),
    divider,
    p(GENERAL_LEGAL_CREDIT),
  ],
  dateline: `**Version 4.0 Last revised:** ${REVISED}`,
  description: `The terms that apply to using ${NAME}.`,
  heading: "Terms of Use",
  path: "/terms",
  schemaType: "WebPage",
  title: "Terms of Use",
};

export const prosePages: ProsePage[] = [aboutPage, contactPage, privacyPage, termsPage];

export const findProsePage = (pathname: string): ProsePage | undefined =>
  prosePages.find((page) => page.path === pathname);
