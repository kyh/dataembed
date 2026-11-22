"use client";

import { useMemo } from "react";
import { iconComponent } from "@repo/ui/components/icon";

import type { Attribute } from "@repo/contract/crm/attribute-schema";
import { hasLiveColumn, isVisibleAttribute } from "@repo/contract/crm/attribute-schema";
import {
  isListOperator,
  JSON_PATH_TYPE,
  REFERENCE_OPERATORS,
} from "@repo/contract/crm/filter-schema";
import type { CrmObject } from "@repo/contract/object/object-schema";
import type { SortField } from "@repo/datagrid/components/data-grid/data-grid-sort-menu";
import type { CellUpdate } from "@repo/datagrid/lib/data-grid-types";
import type { FilterField } from "@repo/datagrid/lib/filter-utils";
import type { FieldGridBinding } from "@repo/plugin-sdk/contributions/field-type-app";
import { appRegistry } from "@/plugins/registry";

import type { RecordUpdate } from "./use-record-list";

const iconOf = (attribute: Attribute) =>
  iconComponent(appRegistry.fieldType(attribute.type)?.declaration.icon);

/** The object a reference points to, with its fields: what the filter menu offers through it. */
export interface RelatedSchema {
  attributes: readonly Attribute[];
  object: Pick<CrmObject, "dataSourceId" | "id">;
}

const REFERENCE_FILTER_OPERATORS = REFERENCE_OPERATORS.filter(
  (operator) => !isListOperator(operator),
);

const filterFieldOf = (attribute: Attribute) => {
  if (attribute.filterVariant === null) {
    return null;
  }

  const field: FilterField = {
    icon: iconOf(attribute),
    id: attribute.id,
    label: attribute.label,
    options: attribute.config.options ?? [],
    variant: attribute.filterVariant,
  };

  if (attribute.type === "record_reference") {
    field.operators = REFERENCE_FILTER_OPERATORS;
  }

  if (attribute.type === JSON_PATH_TYPE) {
    field.takesPath = true;
  }

  return field;
};

const relatedFieldsOf = (
  reference: Attribute,
  dataSourceId: string,
  schemas: readonly RelatedSchema[],
) => {
  const targetId = reference.config.reference?.targetObjectId;
  const schema = schemas.find((candidate) => candidate.object.id === targetId);

  if (reference.type !== "record_reference" || !hasLiveColumn(reference) || !schema) {
    return [];
  }

  if (schema.object.dataSourceId !== dataSourceId) {
    return [];
  }

  return schema.attributes.filter(isVisibleAttribute).flatMap((target) => {
    const field = filterFieldOf(target);

    return field
      ? [
          {
            ...field,
            id: reference.id,
            label: `${reference.label} › ${target.label}`,
            related: target.id,
          },
        ]
      : [];
  });
};

const NO_RELATED = { dataSourceId: "", schemas: [] };

/**
 * Key fields come last, so Add filter and Add sort start on a field people read, not an id; the
 * fields of the records each reference points to after them, when in the same data source.
 */
export const gridFieldsOf = (
  attributes: readonly Attribute[],
  related: { dataSourceId: string; schemas: readonly RelatedSchema[] } = NO_RELATED,
) => {
  const keysLast = attributes.toSorted((a, b) => Number(a.isPrimaryKey) - Number(b.isPrimaryKey));

  const filterFields: FilterField[] = [
    ...keysLast.flatMap((attribute) => filterFieldOf(attribute) ?? []),
    ...attributes.flatMap((attribute) =>
      relatedFieldsOf(attribute, related.dataSourceId, related.schemas),
    ),
  ];

  const sortFields: SortField[] = keysLast.flatMap((attribute) =>
    attribute.sortable
      ? [{ icon: iconOf(attribute), id: attribute.id, label: attribute.label }]
      : [],
  );

  return { filterFields, sortFields };
};

export const useGridFields = (
  attributes: readonly Attribute[],
  dataSourceId: string,
  schemas: readonly RelatedSchema[],
) =>
  useMemo(
    () => gridFieldsOf(attributes, { dataSourceId, schemas }),
    [attributes, dataSourceId, schemas],
  );

export interface UnreadableCell {
  attribute: Attribute;
  expected: NonNullable<FieldGridBinding["codec"]>["expected"];
}

/**
 * Grid cell writes grouped into one update per record. A field whose type carries its values
 * through the cell in another form (a JSON field's text) has each cell read back by its codec;
 * cells it can't read are left out, and their fields named in `unreadable`.
 */
export const groupCellUpdates = (
  updates: CellUpdate[],
  attributesById: ReadonlyMap<string, Attribute>,
) => {
  const grouped = new Map<string, RecordUpdate>();
  const unreadable = new Map<string, UnreadableCell>();

  for (const update of updates) {
    const attribute = attributesById.get(update.columnId);
    const codec = attribute ? appRegistry.fieldType(attribute.type)?.binding.grid.codec : undefined;
    const value = codec ? codec.fromCell(update.value) : update.value;

    if (value === undefined) {
      if (attribute && codec) {
        unreadable.set(attribute.id, { attribute, expected: codec.expected });
      }

      continue;
    }

    const entry = grouped.get(update.rowId) ?? { recordId: update.rowId, values: {} };
    entry.values[update.columnId] = value;
    grouped.set(update.rowId, entry);
  }

  return { unreadable: [...unreadable.values()], updates: [...grouped.values()] };
};
