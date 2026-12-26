import { SCOPES } from "@repo/contract/access";
import { AI_SETTINGS_LOCATION } from "@repo/contract/ai/ai-schema";

import { siteConfig } from "#/lib/site-config.ts";

import type { ProseListItem } from "./markdown.ts";

/** `/llms.txt`, the Markdown home page and the JSON-LD graph all read this, so none drift. */

export const siteSummary = `${siteConfig.name} is open-source tailored software: connect your data (a Postgres database), ask in plain words for an app that fits the way you work, and the copilot builds it from your tables out of ready-made pieces (tables, boards, record pages, live dashboards with the SQL behind every number, buttons). Edit records in place, with Undo, and reshape any of it for yourself or for everyone. One agent can do anything a person can, and external agents get the same tools over MCP.`;

export const siteIntroParagraphs: string[] = [
  `Connect a PostgreSQL database over verified TLS and every table is an object at once: rows are read and written in place, never copied, read-write by default or read-only if you pick. ${siteConfig.name} queries tables and writes rows; it never changes the schema. Its own database keeps only config (pages, views, layouts, plugins, settings) and an activity log of the writes made through it, whose before and after values, kept for 90 days, power one-click undo.`,
  `Pages, dashboards included, are built from a UI spec of ${siteConfig.name}'s own components (numbers with their change from before, charts, funnels, maps, tables, period and value filters), each part bound to a SQL query or a record read that runs as the viewer when the page opens. Right-click a part for Where's this from? (its SQL, the values it ran with and its first rows) or Change this (the copilot rebuilds only that part).`,
  `One agent does every AI job, on the model each workspace picks: the copilot, building dashboards and pages, AI fill over a column and importing records found on the web. It reaches ${siteConfig.name} only through the tools external agents use over MCP, so it can do what its person can and no more. Writes that can be undone run at once; a delete, a credential or a team change that an agent or app asks for waits for a person's approval. Every page and view has an Everyone layer and a Just-me layer, and the activity log names who made each write: a person, the agent, a plugin, an API key or a connected app.`,
];

/** The jobs it's not right for too, so an agent can rule it out fast. */
export const whenToUse = (origin: string) =>
  [
    {
      label: "An app shaped to how one person or team works",
      text: "boards, pages, buttons and automations on your own tables, made by asking and changed the same way, with a version for one person that nobody else sees",
    },
    {
      label: "Asking questions of your own database",
      text: "dashboards built by asking, with filters, the change from the period before and the SQL behind every number, read live from your tables",
    },
    {
      label: "Acting on what a dashboard shows",
      text: "edit the rows behind a number in place, with undo and an activity log, without syncing, exporting or switching tools",
    },
    {
      label: "Filling and finding records with AI",
      text: "AI fill computes a column's values from a prompt, with web search, and keeps the sources it used; web-search imports create records from what they find",
    },
    {
      label: "Letting your own agent query and write your data",
      text: `point an MCP client at ${origin}/mcp and sign in (or give it a workspace API key from ${AI_SETTINGS_LOCATION}), or call the JSON API at ${origin}/api/v1 described by ${origin}/openapi.json with a key`,
    },
    {
      label: "Not a fit",
      text: `high-volume event analytics, a data warehouse, schema migrations, marketing email automation, or databases other than Postgres; sign-up is invite-only and every call needs an account or an API key, but for one read-only demo a person can open in a browser at ${origin}/demo`,
    },
  ] satisfies ProseListItem[];

export const agentEndpoints = [
  {
    href: "/mcp",
    label: "/mcp",
    text: "MCP server (Streamable HTTP, stateless) with a tool for each operation of the app an agent can do (`workspaces_describe`, `records_list`, `records_update`, …), the same tools the app's own agent uses, limited to the credential's scope and its person's role — authenticated by signing in (OAuth 2.1, discovered from `/.well-known/oauth-protected-resource/mcp`) or with an API key (`Authorization: Bearer de_…`)",
  },
  {
    href: "/openapi.json",
    label: "/openapi.json",
    text: "OpenAPI 3 spec for the JSON API: objects, fields, records, views, layouts, data sources, SQL, plugins, activity, jobs, approvals, API keys and the team",
  },
  {
    href: "/api/v1",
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
] satisfies { href: string; label: string; text: string }[];

export const markdownVersions =
  "The home page, the docs, About, Contact, Privacy and Terms also answer `Accept: text/markdown` with a Markdown version of themselves; app pages are HTML only.";
