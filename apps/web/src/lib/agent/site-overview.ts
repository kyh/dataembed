import { SCOPES } from "@repo/contract/access";
import { AI_SETTINGS_LOCATION } from "@repo/contract/ai/ai-schema";

import { siteConfig } from "@/lib/site-config";

import type { ProseListItem } from "./site-pages";

/**
 * The single description of what the product is and when an agent should
 * reach for it. `/llms.txt`, the Markdown home page and the JSON-LD graph all
 * read from here, so none of them drift from the others.
 */

export const siteSummary = `${siteConfig.name} is an AI-native CRM that is a view on your Postgres: every table is browsable, editable and queryable in place, one agent can do anything a person can (the side-panel copilot, AI fill, web-search imports, building plugins), and views, layouts and plugins are config that people, or the agent when asked, change for themselves or for everyone. External agents get the same tools over MCP.`;

export const siteIntroParagraphs: string[] = [
  `Connect a PostgreSQL database over verified TLS and every table is an object at once: rows are read and written in place, never copied, read-write by default, and schema changes (adding a column, creating a table) need their own grant. ${siteConfig.name}'s own database keeps only config (views, layouts, plugins, settings) and an activity log of the writes made through it, whose before and after values, kept for 90 days, power one-click undo.`,
  `One agent, on Claude Managed Agents, does every AI job: the copilot, AI fill over a column, importing records found on the web, and building plugins and views. It reaches ${siteConfig.name} only through the MCP tools external agents use, so it can do what its person can and no more. Writes that can be undone run at once; a delete, a schema change, a credential or a team change that an agent or app asks for waits for a person's approval. The activity log names who made each write: a person, the agent, a plugin, an API key or a connected app.`,
  "The core ships as plugins on the same API, and plugins built inside the app are a UI spec rendered with the app's own components, with a sandboxed frame as the escape hatch. Every view and page layout has an Everyone layer and a Just-me layer: a person's tweaks, and the agent's changes when asked, save to Just me until an owner or admin saves them for everyone.",
];

/**
 * Concrete jobs this is right for — and the ones it is not, so an agent can
 * rule it out fast. `origin` is the deployment serving the document, so the
 * MCP and API URLs point at it.
 */
export const whenToUse = (origin: string): ProseListItem[] => [
  {
    label: "Running customer data an agent can work on",
    text: "people, companies, deals or any other table in your database, with filters, saved views, charts, record pages and an activity log you can undo from",
  },
  {
    label: "Keeping the data in your own database",
    text: "connect a Postgres you run and work on its tables in place, without syncing or exporting them",
  },
  {
    label: "Filling and finding records with AI",
    text: "AI fill computes a column's values from a prompt, with web search, and keeps the sources it used; web-search imports create records from what they find",
  },
  {
    label: "Letting your own agent operate the CRM",
    text: `point an MCP client at ${origin}/api/mcp and sign in (or give it a workspace API key from ${AI_SETTINGS_LOCATION}), or call the JSON API at ${origin}/api/v1 described by ${origin}/openapi.json with a key`,
  },
  {
    label: "Not a fit",
    text: "high-volume event analytics, a data warehouse, marketing email automation, or databases other than Postgres; sign-up is invite-only and there are no anonymous workspaces, so every call needs an account or an API key",
  },
];

/** Machine-readable surfaces, with what each one returns. */
export const agentEndpoints: ProseListItem[] = [
  {
    label: "/api/mcp",
    text: "MCP server (Streamable HTTP, stateless) with a tool for each operation of the app an agent can do (`workspace_describe`, `records_list`, `records_update`, …), the same tools the app's own agent uses, limited to the credential's scope and its person's role — authenticated by signing in (OAuth 2.1, discovered from `/.well-known/oauth-protected-resource/api/mcp`) or with an API key (`Authorization: Bearer de_…`)",
  },
  {
    href: "/openapi.json",
    label: "/openapi.json",
    text: "OpenAPI 3 spec for the JSON API: objects, attributes, records, views, layouts, data sources, SQL, schema changes, plugins, activity, jobs, approvals, API keys and the team",
  },
  {
    label: "/api/v1/<namespace>/<operation>",
    text: `the JSON API itself; every operation is a POST with a JSON body, and one in a workspace names it by slug (\`workspace\`; an API key names its own); errors are JSON with \`code\` and \`message\`, and API keys have one scope, each including the one before (${SCOPES.map((scope) => `\`${scope}\``).join(", ")})`,
  },
  {
    href: "/docs/agents",
    label: "Agents guide",
    text: "connecting Claude, ChatGPT, Claude Code, Cursor and others; every scope and tool",
  },
  {
    href: "/docs/api",
    label: "API guide",
    text: "authentication, scopes and worked curl examples",
  },
  { href: "/sitemap.xml", label: "/sitemap.xml", text: "every indexable URL" },
  {
    label: "Markdown for any page",
    text: "send `Accept: text/markdown` to any page URL and the same content comes back as Markdown",
  },
];
