import { SCOPES } from "@repo/contract/access";
import { AI_SETTINGS_LOCATION } from "@repo/contract/ai/ai-schema";

import { siteConfig } from "@/lib/site-config";

import type { ProseListItem } from "./site-pages";

/**
 * The single description of what the product is and when an agent should
 * reach for it. `/llms.txt`, the Markdown home page and the JSON-LD graph all
 * read from here, so none of them drift from the others.
 */

export const siteSummary = `${siteConfig.name} is an AI-native CRM you can rebuild: records live in a Postgres database (one we manage, or your own), objects, fields and views are yours to shape, AI columns fill values with cited evidence, and the built-in copilot — or your own agent over MCP — works on the records through the same API the app uses.`;

export const siteIntroParagraphs: string[] = [
  `A workspace starts with People, Companies and Deals on a managed Postgres. Connect your own database and its tables become objects: rows are read and written in place (read-only by default), never copied, and no DDL ever runs against your schema. Data the app adds — saved views, AI values and their evidence, plugin data, the activity log — lives in ${siteConfig.name}'s own database, keyed to your records.`,
  "Features ship as plugins on the API the core uses: web search creates records from pages that match a description, AI attributes fill a column from a prompt with sources and quotes, and copilot instructions give the built-in agent standing guidance. Every write records who made it — a person, the copilot, a plugin or an API key.",
];

/**
 * Concrete jobs this is right for — and the ones it is not, so an agent can
 * rule it out fast. `origin` is the deployment serving the document, so the
 * MCP and API URLs point at it.
 */
export const whenToUse = (origin: string): ProseListItem[] => [
  {
    label: "Running customer data an agent can work on",
    text: "people, companies, deals or any object you define, with filters, saved views, a record page and an activity log of every change",
  },
  {
    label: "Keeping the data in your own database",
    text: "connect a Postgres you run and work on its tables as CRM objects without syncing or exporting them",
  },
  {
    label: "Filling and finding records with AI",
    text: "AI columns compute a value per record from a prompt, citing the pages and quotes they used; web search creates new records from what it finds",
  },
  {
    label: "Letting your own agent operate the CRM",
    text: `point an MCP client at ${origin}/api/mcp and sign in (or give it a workspace API key from ${AI_SETTINGS_LOCATION}), or call the JSON API at ${origin}/api/v1 described by ${origin}/openapi.json with a key`,
  },
  {
    label: "Not a fit",
    text: "high-volume event analytics, a data warehouse, marketing email automation, or databases other than Postgres; there are no anonymous workspaces, so every call needs an account or an API key",
  },
];

/** Machine-readable surfaces, with what each one returns. */
export const agentEndpoints: ProseListItem[] = [
  {
    label: "/api/mcp",
    text: "MCP server (Streamable HTTP, stateless) with a tool for each operation of the app an agent can do (`workspace_describe`, `records_list`, `records_update`, …), the same tools the copilot uses, limited to the credential's scope and its person's role — authenticated by signing in (OAuth 2.1, discovered from `/.well-known/oauth-protected-resource/api/mcp`) or with an API key (`Authorization: Bearer de_…`)",
  },
  {
    href: "/openapi.json",
    label: "/openapi.json",
    text: "OpenAPI 3 spec for the JSON API: objects, attributes, records, views, data sources, plugins, settings, API keys and the team",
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
