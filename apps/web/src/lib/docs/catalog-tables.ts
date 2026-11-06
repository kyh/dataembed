/**
 * The docs' tables that come from the contract, so they never drift from what the app enforces:
 * the scopes (`SCOPES`), every agent tool with the scope and role it needs (`agentCatalog()`),
 * the operations only people do, with the reason agents are told (`excludedOperations()`), and
 * the slots a panel can fill (`SLOTS`).
 *
 * One table model, two renderings: the docs page renders it as HTML
 * (`components/docs/catalog-tables.tsx`), and each page's Markdown (what `Accept: text/markdown`
 * returns) gets it as a GFM table in place of the component's placeholder.
 */
import type { Scope, ScopeInfo } from "@repo/contract/access";
import { DEFAULT_KEY_SCOPES, isAdminScope, SCOPE_IDS, SCOPES } from "@repo/contract/access";
import type { AgentToolInfo } from "@repo/contract/agent-catalog";
import { agentCatalog, excludedOperations } from "@repo/contract/agent-catalog";
import { SLOT_IDS, SLOTS } from "@repo/contract/plugin/slots";
import type { MemberRole } from "@repo/contract/workspace/workspace-schema";
import type { PlaceholderData } from "fumadocs-core/mdx-plugins/remark-llms.runtime";
import { renderPlaceholder } from "fumadocs-core/mdx-plugins/remark-llms.runtime";
import { z } from "zod";

import type { CatalogComponent } from "./catalog-components";

/** A cell: prose, or a name to show as code (a scope, a tool, an operation). */
export interface DocCell {
  code?: true;
  text: string;
}

export interface DocTable {
  columns: string[];
  rows: DocCell[][];
}

const prose = (text: string): DocCell => ({ text });
const code = (text: string): DocCell => ({ code: true, text });

/** Who may call it: the least role of the person a call acts for. */
const WHO: Record<MemberRole, string> = {
  admin: "Owners and admins",
  member: "Any member",
  owner: "Owners",
};

const scopeGroupSchema = z.enum(["standard", "admin"]);
export type ScopeGroup = z.infer<typeof scopeGroupSchema>;

/**
 * One group of scopes: the standard ones, with whether a new API key starts with each, or the
 * admin permissions, with who may grant each (they are off until someone does).
 */
export const scopeTable = (group: ScopeGroup): DocTable => {
  const admin = group === "admin";
  const lastCell = (scope: ScopeInfo) => {
    if (admin) {
      return WHO[scope.grantRole];
    }
    return DEFAULT_KEY_SCOPES.includes(scope.id) ? "On" : "Off";
  };
  return {
    columns: ["Scope", "Shown as", "Allows", admin ? "Granted by" : "New API keys"],
    rows: SCOPES.filter((scope) => isAdminScope(scope.id) === admin).map((scope) => [
      code(scope.id),
      prose(scope.label),
      prose(scope.description),
      prose(lastCell(scope)),
    ]),
  };
};

/** How a table names a procedure: as the agent tool, or as the API operation. */
const namingSchema = z.enum(["tools", "operations"]);
export type Naming = z.infer<typeof namingSchema>;

/** Tools needing no scope first, then by scope in `SCOPES` order, each in contract order. */
const scopeOrder = (scope: Scope | null) => (scope === null ? -1 : SCOPE_IDS.indexOf(scope));

const byScope = (tools: readonly AgentToolInfo[]) =>
  tools.toSorted((a, b) => scopeOrder(a.access.scope) - scopeOrder(b.access.scope));

/** Every agent tool (or API operation agents may call), what it does and what it needs. */
export const agentToolTable = (naming: Naming): DocTable => ({
  columns: [naming === "tools" ? "Tool" : "Operation", "What it does", "Scope", "Who"],
  rows: byScope(agentCatalog()).map((tool) => [
    code(naming === "tools" ? tool.name : tool.path.join(".")),
    prose(tool.summary),
    tool.access.scope === null ? prose("none") : code(tool.access.scope),
    prose(WHO[tool.access.role]),
  ]),
});

/** The operations only people signed in do, each with why agents can't and where it's done. */
export const excludedTable = (): DocTable => ({
  columns: ["Operation", "What it does", "Why agents can't"],
  rows: excludedOperations().map((operation) => [
    code(operation.path.join(".")),
    prose(operation.summary),
    prose(operation.access.reason),
  ]),
});

/** Every slot a panel can fill, with the surface it's on and how many of its sections show. */
export const slotsTable = (): DocTable => ({
  columns: ["Slot", "Surface", "Name", "What it is", "Shows"],
  rows: SLOT_IDS.map((slot) => {
    const { cardinality, description, surface, title } = SLOTS[slot];
    return [
      code(slot),
      code(surface),
      prose(title),
      prose(description),
      prose(cardinality === "additive" ? "Every shown section" : "Its first shown section"),
    ];
  }),
});

const markdownCell = (cell: DocCell) => {
  const text = cell.text.replaceAll(/\s+/gu, " ").replaceAll("|", String.raw`\|`);
  return cell.code ? `\`${text}\`` : text;
};

const markdownRow = (cells: readonly string[]) => `| ${cells.join(" | ")} |`;

/** A GFM pipe table. */
export const tableMarkdown = (table: DocTable): string =>
  [
    markdownRow(table.columns),
    markdownRow(table.columns.map(() => "---")),
    ...table.rows.map((row) => markdownRow(row.map(markdownCell))),
  ].join("\n");

/**
 * Each component's attributes, as a page passes them (all optional). Strict, so a typo in a page
 * fails the docs test rather than quietly rendering the default.
 */
const toolsAttributes = z.strictObject({ naming: namingSchema.default("tools") });
const scopesAttributes = z.strictObject({ group: scopeGroupSchema.default("standard") });
const noAttributes = z.strictObject({});

const MARKDOWN: Record<CatalogComponent, (data: PlaceholderData) => string> = {
  AgentTools: ({ attributes }) =>
    tableMarkdown(agentToolTable(toolsAttributes.parse(attributes).naming)),
  ExcludedOperations: ({ attributes }) => {
    noAttributes.parse(attributes);
    return tableMarkdown(excludedTable());
  },
  Scopes: ({ attributes }) => tableMarkdown(scopeTable(scopesAttributes.parse(attributes).group)),
  Slots: ({ attributes }) => {
    noAttributes.parse(attributes);
    return tableMarkdown(slotsTable());
  },
};

/**
 * A docs page's processed Markdown with each catalog component's placeholder filled in. A
 * placeholder whose attributes don't parse stays as it is.
 */
export const renderCatalogPlaceholders = (markdown: string): Promise<string> =>
  renderPlaceholder(markdown, MARKDOWN);
