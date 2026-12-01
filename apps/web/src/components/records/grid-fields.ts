"use client";

import type { Field } from "@repo/contract/field/field-schema";
import { hasLiveColumn, isVisibleField } from "@repo/contract/field/field-schema";
import {
  isListOperator,
  JSON_PATH_TYPE,
  REFERENCE_OPERATORS,
} from "@repo/contract/filter/filter-schema";
import type { CrmObject } from "@repo/contract/object/object-schema";
import type { SortField } from "@repo/datagrid/components/data-grid/data-grid-sort-menu";
import type { CellUpdate } from "@repo/datagrid/lib/data-grid-types";
import type { FilterField } from "@repo/datagrid/lib/filter-utils";
import type { FieldGridBinding } from "@repo/plugin-sdk/contributions/field-type-app";
import { iconComponent } from "@repo/ui/components/icon";
import { useMemo } from "react";

import { appRegistry } from "#/plugin-host/registry.ts";

import type { RecordUpdate } from "./use-record-list.ts";

const iconOf = (field: Field) => iconComponent(appRegistry.fieldType(field.type)?.declaration.icon);

/** The object a reference points to, with its fields: what the filter menu offers through it. */
export interface RelatedSchema {
  fields: readonly Field[];
  object: Pick<CrmObject, "dataSourceId" | "id">;
}

const REFERENCE_FILTER_OPERATORS = REFERENCE_OPERATORS.filter(
  (operator) => !isListOperator(operator),
);

const filterFieldOf = (field: Field) => {
  if (field.filterVariant === null) {
    return null;
  }

  const filterField: FilterField = {
    icon: iconOf(field),
    id: field.id,
    label: field.label,
    options: field.config.options ?? [],
    variant: field.filterVariant,
  };

  if (field.type === "record_reference") {
    filterField.operators = REFERENCE_FILTER_OPERATORS;
  }

  if (field.type === JSON_PATH_TYPE) {
    filterField.takesPath = true;
  }

  return filterField;
};

const relatedFieldsOf = (
  reference: Field,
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

  return schema.fields.filter(isVisibleField).flatMap((target) => {
    const filterField = filterFieldOf(target);

    return filterField
      ? [
          {
            ...filterField,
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
  fields: readonly Field[],
  related: { dataSourceId: string; schemas: readonly RelatedSchema[] } = NO_RELATED,
) => {
  const keysLast = fields.toSorted((a, b) => Number(a.isPrimaryKey) - Number(b.isPrimaryKey));

  const filterFields: FilterField[] = [
    ...keysLast.flatMap((field) => filterFieldOf(field) ?? []),
    ...fields.flatMap((field) => relatedFieldsOf(field, related.dataSourceId, related.schemas)),
  ];

  const sortFields: SortField[] = keysLast.flatMap((field) =>
    field.sortable ? [{ icon: iconOf(field), id: field.id, label: field.label }] : [],
  );

  return { filterFields, sortFields };
};

export const useGridFields = (
  fields: readonly Field[],
  dataSourceId: string,
  schemas: readonly RelatedSchema[],
) =>
  useMemo(() => gridFieldsOf(fields, { dataSourceId, schemas }), [fields, dataSourceId, schemas]);

export interface UnreadableCell {
  field: Field;
  expected: NonNullable<FieldGridBinding["codec"]>["expected"];
}

/**
 * Grid cell writes grouped into one update per record. A field whose type carries its values
 * through the cell in another form (a JSON field's text) has each cell read back by its codec;
 * cells it can't read are left out, and their fields named in `unreadable`.
 */
export const groupCellUpdates = (updates: CellUpdate[], fieldsById: ReadonlyMap<string, Field>) => {
  const grouped = new Map<string, RecordUpdate>();
  const unreadable = new Map<string, UnreadableCell>();

  for (const update of updates) {
    const field = fieldsById.get(update.columnId);
    const codec = field ? appRegistry.fieldType(field.type)?.binding.grid.codec : undefined;
    const value = codec ? codec.fromCell(update.value) : update.value;

    if (value === undefined) {
      if (field && codec) {
        unreadable.set(field.id, { field, expected: codec.expected });
      }

      continue;
    }

    const entry = grouped.get(update.rowId) ?? { recordId: update.rowId, values: {} };
    entry.values[update.columnId] = value;
    grouped.set(update.rowId, entry);
  }

  return { unreadable: [...unreadable.values()], updates: [...grouped.values()] };
};
