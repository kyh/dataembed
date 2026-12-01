import type { AgentAccess, Scope } from "@repo/contract/access";
import { SCOPE_INFOS, SCOPES } from "@repo/contract/access";
import type { AgentToolInfo } from "@repo/contract/agent-catalog";
import { agentCatalog, excludedOperations } from "@repo/contract/agent-catalog";
import { PLACE_IDS, PLACES } from "@repo/contract/plugin/places";
import { uiNodeSchema } from "@repo/contract/plugin/ui-spec";
import { procedureNameOf } from "@repo/contract/procedure-path";
import type { PlaceholderData } from "fumadocs-core/mdx-plugins/remark-llms.runtime";
import { renderPlaceholder } from "fumadocs-core/mdx-plugins/remark-llms.runtime";
import { z } from "zod";

import { gfmTable } from "#/lib/agent/markdown.ts";

import type { CatalogComponent } from "./catalog-components.ts";

export interface DocCell {
  code?: true;
  text: string;
}

export interface DocTable {
  columns: string[];
  rows: DocCell[][];
}

const prose = (text: string) => ({ text });
const code = (text: string) => ({ code: true, text }) satisfies DocCell;

const HOLDERS: Record<Scope, string> = {
  admin: "Owners and admins",
  read: "Anyone in the workspace, viewers too",
  write: "Members, admins and owners",
};

const holders = (scope: Scope) => HOLDERS[scope];

const callers = (access: AgentAccess) =>
  access.ownerOnly === true ? "Owners" : holders(access.scope);

export const scopeTable = () =>
  ({
    columns: ["Scope", "Shown as", "Allows", "Granted by"],
    rows: SCOPE_INFOS.map((scope) => [
      code(scope.id),
      prose(scope.label),
      prose(scope.description),
      prose(holders(scope.id)),
    ]),
  }) satisfies DocTable;

const namingSchema = z.enum(["tools", "operations"]);

export type Naming = z.infer<typeof namingSchema>;

const byScope = (tools: readonly AgentToolInfo[]) =>
  tools.toSorted((a, b) => SCOPES.indexOf(a.access.scope) - SCOPES.indexOf(b.access.scope));

export const agentToolTable = (naming: Naming) =>
  ({
    columns: [naming === "tools" ? "Tool" : "Operation", "What it does", "Scope", "Who"],
    rows: byScope(agentCatalog()).map((tool) => [
      code(naming === "tools" ? tool.name : procedureNameOf(tool.path)),
      prose(tool.summary),
      code(tool.access.scope),
      prose(callers(tool.access)),
    ]),
  }) satisfies DocTable;

export const excludedTable = () =>
  ({
    columns: ["Operation", "What it does", "Why agents can't"],
    rows: excludedOperations().map((operation) => [
      code(procedureNameOf(operation.path)),
      prose(operation.summary),
      prose(operation.access.reason),
    ]),
  }) satisfies DocTable;

export const placesTable = () =>
  ({
    columns: ["Place", "Surface", "Name", "What it is", "Shows"],
    rows: PLACE_IDS.map((place) => {
      const { cardinality, description, surface, title } = PLACES[place];

      return [
        code(place),
        code(surface),
        prose(title),
        prose(description),
        prose(cardinality === "additive" ? "Every shown section" : "Its first shown section"),
      ];
    }),
  }) satisfies DocTable;

const mayBeLeftOut = (schema: z.ZodType) =>
  schema instanceof z.ZodOptional || schema instanceof z.ZodDefault;

const propsOf = (props: Readonly<Record<string, z.ZodType>>) =>
  Object.entries(props)
    .filter(([name]) => name !== "type")
    .map(([name, schema]) => (mayBeLeftOut(schema) ? `${name}?` : name))
    .join(", ");

export const uiSpecTable = () =>
  ({
    columns: ["Node", "What it shows", "Props"],
    rows: uiNodeSchema.options.map((node) => [
      code(node.shape.type.value),
      prose(node.description ?? ""),
      code(propsOf(node.shape)),
    ]),
  }) satisfies DocTable;

export const tableMarkdown = (table: DocTable) =>
  gfmTable(
    table.columns,
    table.rows.map((row) => row.map((cell) => (cell.code ? `\`${cell.text}\`` : cell.text))),
  );

const toolsAttributes = z.strictObject({ naming: namingSchema.default("tools") });
const noAttributes = z.strictObject({});

const plainTable =
  (table: () => DocTable) =>
  ({ attributes }: PlaceholderData) => {
    noAttributes.parse(attributes);

    return tableMarkdown(table());
  };

const MARKDOWN: Record<CatalogComponent, (data: PlaceholderData) => string> = {
  AgentTools: ({ attributes }) =>
    tableMarkdown(agentToolTable(toolsAttributes.parse(attributes).naming)),
  ExcludedOperations: plainTable(excludedTable),
  Scopes: plainTable(scopeTable),
  Places: plainTable(placesTable),
  UiSpecCatalog: plainTable(uiSpecTable),
};

/** A placeholder whose attributes don't parse stays as it is. */
export const renderCatalogPlaceholders = async (markdown: string) =>
  await renderPlaceholder(markdown, MARKDOWN);
