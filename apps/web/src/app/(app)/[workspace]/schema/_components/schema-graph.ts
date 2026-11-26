import { Graph, layout } from "@dagrejs/dagre";
import type { Field } from "@repo/contract/field/field-schema";
import { hasLiveColumn } from "@repo/contract/field/field-schema";
import type { ObjectDiagram } from "@repo/contract/object/structure-schema";
import { z } from "zod";

export const TABLE_WIDTH = 248;
export const HEADER_HEIGHT = 44;
export const ROW_HEIGHT = 26;

interface DiagramField {
  column: string;
  id: string;
  isKey: boolean;
  isReference: boolean;
  isTarget: boolean;
  type: string;
}

export interface DiagramTable {
  fields: DiagramField[];
  hidden: boolean;
  icon: string;
  id: string;
  label: string;
  missing: boolean;
  slug: string;
  table: string;
}

export interface DiagramLink {
  id: string;
  source: string;
  sourceField: string;
  target: string;
  /** The field it points at, or null for the table as a whole. */
  targetField: string | null;
}

const placedSchema = z.object({ x: z.number().optional(), y: z.number().optional() });

const targetsOf = (diagram: ObjectDiagram) =>
  new Set(
    diagram.objects.flatMap(({ fields }) =>
      fields.flatMap(({ config: { reference } }) =>
        reference ? [`${reference.targetObjectId}:${reference.targetColumns[0]}`] : [],
      ),
    ),
  );

const fieldOf = (field: Field, targets: ReadonlySet<string>) =>
  ({
    column: field.sourceColumn,
    id: field.id,
    isKey: field.isPrimaryKey,
    isReference: field.config.reference !== undefined,
    isTarget: targets.has(`${field.objectId}:${field.sourceColumn}`),
    type: `${field.sourceType}${field.isArray ? "[]" : ""}`,
  }) satisfies DiagramField;

/** Each object a box of its live fields; each reference to an object in it, a link. */
export const diagramOf = (diagram: ObjectDiagram) => {
  const byId = new Map(diagram.objects.map((entry) => [entry.object.id, entry]));
  const targets = targetsOf(diagram);

  const tables = diagram.objects.map(
    ({ fields, object }) =>
      ({
        fields: fields
          .filter(hasLiveColumn)
          .toSorted((a, b) => a.position - b.position)
          .map((field) => fieldOf(field, targets)),
        hidden: object.hidden,
        icon: object.icon,
        id: object.id,
        label: object.labelPlural,
        missing: object.missing,
        slug: object.slug,
        table: `${object.sourceSchema}.${object.sourceTable}`,
      }) satisfies DiagramTable,
  );

  const links = diagram.objects.flatMap(({ fields, object }) =>
    fields.filter(hasLiveColumn).flatMap((field) => {
      const { reference } = field.config;
      const target = reference ? byId.get(reference.targetObjectId) : undefined;

      if (!reference || !target) {
        return [];
      }

      const [targetColumn] = reference.targetColumns;

      const targetField = target.fields.find(
        (candidate) => hasLiveColumn(candidate) && candidate.sourceColumn === targetColumn,
      );

      return [
        {
          id: `${object.id}:${field.id}`,
          source: object.id,
          sourceField: field.id,
          target: target.object.id,
          targetField: targetField?.id ?? null,
        } satisfies DiagramLink,
      ];
    }),
  );

  return { links, tables };
};

export const tableHeight = (table: Pick<DiagramTable, "fields">) =>
  HEADER_HEIGHT + Math.max(table.fields.length, 1) * ROW_HEIGHT;

/**
 * Top-left corners, left to right along the references: a table that points at another sits
 * before it. Tables with no link line up below.
 */
export const layOut = (
  tables: readonly DiagramTable[],
  links: readonly Pick<DiagramLink, "source" | "target">[],
) => {
  const graph = new Graph({ multigraph: true });
  graph.setGraph({ marginx: 24, marginy: 24, nodesep: 32, rankdir: "LR", ranksep: 96 });
  graph.setDefaultEdgeLabel(() => ({}));

  for (const table of tables) {
    graph.setNode(table.id, { height: tableHeight(table), width: TABLE_WIDTH });
  }

  for (const [index, link] of links.entries()) {
    if (link.source !== link.target) {
      graph.setEdge(link.source, link.target, {}, String(index));
    }
  }

  layout(graph);

  return new Map(
    tables.map((table) => {
      const { x = 0, y = 0 } = placedSchema.parse(graph.node(table.id));

      return [table.id, { x: x - TABLE_WIDTH / 2, y: y - tableHeight(table) / 2 }];
    }),
  );
};
