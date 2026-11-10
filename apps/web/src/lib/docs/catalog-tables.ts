/**
 * Docs tables built from the contract, so they never drift from what the app enforces. One model,
 * rendered as HTML (`components/docs/catalog-tables.tsx`) and as GFM in each page's Markdown.
 */
import type { AgentAccess, Scope } from "@repo/contract/access";
import { roleCeiling, SCOPE_INFOS, SCOPES, scopeReaches } from "@repo/contract/access";
import type { AgentToolInfo } from "@repo/contract/agent-catalog";
import { agentCatalog, excludedOperations } from "@repo/contract/agent-catalog";
import { SLOT_IDS, SLOTS } from "@repo/contract/plugin/slots";
import { uiNodeSchema } from "@repo/contract/plugin/ui-spec";
import { procedureNameOf } from "@repo/contract/procedure-path";
import type { PlaceholderData } from "fumadocs-core/mdx-plugins/remark-llms.runtime";
import { renderPlaceholder } from "fumadocs-core/mdx-plugins/remark-llms.runtime";
import { z } from "zod";

import type { CatalogComponent } from "./catalog-components";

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

const callers = (access: AgentAccess) =>
  access.ownerOnly === true ? "Owners" : holders(access.scope);

export const scopeTable = (): DocTable => ({
  columns: ["Scope", "Shown as", "Allows", "Granted by"],
  rows: SCOPE_INFOS.map((scope) => [
    code(scope.id),
    prose(scope.label),
    prose(scope.description),
    prose(holders(scope.id)),
  ]),
});

const namingSchema = z.enum(["tools", "operations"]);
export type Naming = z.infer<typeof namingSchema>;

const byScope = (tools: readonly AgentToolInfo[]) =>
  tools.toSorted((a, b) => SCOPES.indexOf(a.access.scope) - SCOPES.indexOf(b.access.scope));

export const agentToolTable = (naming: Naming): DocTable => ({
  columns: [naming === "tools" ? "Tool" : "Operation", "What it does", "Scope", "Who"],
  rows: byScope(agentCatalog()).map((tool) => [
    code(naming === "tools" ? tool.name : procedureNameOf(tool.path)),
    prose(tool.summary),
    code(tool.access.scope),
    prose(callers(tool.access)),
  ]),
});

export const excludedTable = (): DocTable => ({
  columns: ["Operation", "What it does", "Why agents can't"],
  rows: excludedOperations().map((operation) => [
    code(procedureNameOf(operation.path)),
    prose(operation.summary),
    prose(operation.access.reason),
  ]),
});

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

const propsOf = (props: Readonly<Record<string, z.ZodType>>) =>
  Object.entries(props)
    .filter(([name]) => name !== "type")
    .map(([name, schema]) => (mayBeLeftOut(schema) ? `${name}?` : name))
    .join(", ");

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

export const tableMarkdown = (table: DocTable): string =>
  [
    markdownRow(table.columns),
    markdownRow(table.columns.map(() => "---")),
    ...table.rows.map((row) => markdownRow(row.map(markdownCell))),
  ].join("\n");

/** Strict, so a typo in a page fails the docs test rather than quietly rendering the default. */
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

/** A placeholder whose attributes don't parse stays as it is. */
export const renderCatalogPlaceholders = (markdown: string): Promise<string> =>
  renderPlaceholder(markdown, MARKDOWN);
