/**
 * The docs' tables that come from the contract, so they never drift from what the app enforces:
 * the scopes (`SCOPE_INFOS`), every agent tool with the scope and role it needs (`agentCatalog()`),
 * the operations only people do, with the reason agents are told (`excludedOperations()`), the
 * slots a panel can fill (`SLOTS`), and the nodes a workspace plugin's spec may hold
 * (`uiNodeSchema`).
 *
 * One table model, two renderings: the docs page renders it as HTML
 * (`components/docs/catalog-tables.tsx`), and each page's Markdown (what `Accept: text/markdown`
 * returns) gets it as a GFM table in place of the component's placeholder.
 */
import type { AgentAccess, Scope } from "@repo/contract/access";
import { roleCeiling, SCOPE_INFOS, SCOPES, scopeReaches } from "@repo/contract/access";
import type { AgentToolInfo } from "@repo/contract/agent-catalog";
import { agentCatalog, excludedOperations } from "@repo/contract/agent-catalog";
import { SLOT_IDS, SLOTS } from "@repo/contract/plugin/slots";
import { uiNodeSchema } from "@repo/contract/plugin/ui-spec";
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

/** Who holds a scope, and so may grant it: the roles whose ceiling reaches it. */
const holders = (scope: Scope) =>
  scopeReaches(roleCeiling("member"), scope) ? "Any member" : "Owners and admins";

/** Who may call a tool: the roles whose ceiling reaches its scope, or owners alone. */
const callers = (access: AgentAccess) =>
  access.ownerOnly === true ? "Owners" : holders(access.scope);

/** Every scope, lowest first, each including the ones before it, with who may grant it. */
export const scopeTable = (): DocTable => ({
  columns: ["Scope", "Shown as", "Allows", "Granted by"],
  rows: SCOPE_INFOS.map((scope) => [
    code(scope.id),
    prose(scope.label),
    prose(scope.description),
    prose(holders(scope.id)),
  ]),
});

/** How a table names a procedure: as the agent tool, or as the API operation. */
const namingSchema = z.enum(["tools", "operations"]);
export type Naming = z.infer<typeof namingSchema>;

/** By scope, lowest first, each in contract order. */
const byScope = (tools: readonly AgentToolInfo[]) =>
  tools.toSorted((a, b) => SCOPES.indexOf(a.access.scope) - SCOPES.indexOf(b.access.scope));

/** Every agent tool (or API operation agents may call), what it does and what it needs. */
export const agentToolTable = (naming: Naming): DocTable => ({
  columns: [naming === "tools" ? "Tool" : "Operation", "What it does", "Scope", "Who"],
  rows: byScope(agentCatalog()).map((tool) => [
    code(naming === "tools" ? tool.name : tool.path.join(".")),
    prose(tool.summary),
    code(tool.access.scope),
    prose(callers(tool.access)),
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

const mayBeLeftOut = (schema: z.ZodType) =>
  schema instanceof z.ZodOptional || schema instanceof z.ZodDefault;

/** A node's props as a spec writes them, `type` aside: the optional ones end in `?`. */
const propsOf = (props: Readonly<Record<string, z.ZodType>>) =>
  Object.entries(props)
    .filter(([name]) => name !== "type")
    .map(([name, schema]) => (mayBeLeftOut(schema) ? `${name}?` : name))
    .join(", ");

/** Every node a workspace plugin's spec may hold, in catalog order, with what it shows. */
export const uiSpecTable = (): DocTable => ({
  columns: ["Node", "What it shows", "Props"],
  rows: uiNodeSchema.options.map((node) => [
    code(node.shape.type.value),
    prose(node.description ?? ""),
    code(propsOf(node.shape)),
  ]),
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
const noAttributes = z.strictObject({});

const MARKDOWN: Record<CatalogComponent, (data: PlaceholderData) => string> = {
  AgentTools: ({ attributes }) =>
    tableMarkdown(agentToolTable(toolsAttributes.parse(attributes).naming)),
  ExcludedOperations: ({ attributes }) => {
    noAttributes.parse(attributes);
    return tableMarkdown(excludedTable());
  },
  Scopes: ({ attributes }) => {
    noAttributes.parse(attributes);
    return tableMarkdown(scopeTable());
  },
  Slots: ({ attributes }) => {
    noAttributes.parse(attributes);
    return tableMarkdown(slotsTable());
  },
  UiSpecCatalog: ({ attributes }) => {
    noAttributes.parse(attributes);
    return tableMarkdown(uiSpecTable());
  },
};

/**
 * A docs page's processed Markdown with each catalog component's placeholder filled in. A
 * placeholder whose attributes don't parse stays as it is.
 */
export const renderCatalogPlaceholders = (markdown: string): Promise<string> =>
  renderPlaceholder(markdown, MARKDOWN);
