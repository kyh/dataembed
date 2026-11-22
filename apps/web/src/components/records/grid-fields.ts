"use client";

import type { Field } from "@repo/contract/field/field-schema";
import type { SortField } from "@repo/datagrid/components/data-grid/data-grid-sort-menu";
import type { CellUpdate } from "@repo/datagrid/lib/data-grid-types";
import type { FilterField } from "@repo/datagrid/lib/filter-utils";
import type { FieldGridBinding } from "@repo/plugin-sdk/contributions/field-type-app";
import { iconComponent } from "@repo/ui/components/icon";
import { useMemo } from "react";

import { appRegistry } from "@/plugin-host/registry";

import type { RecordUpdate } from "./use-record-list";

const iconOf = (field: Field) => iconComponent(appRegistry.fieldType(field.type)?.declaration.icon);

/** Key fields come last, so Add filter and Add sort start on a field people read, not an id. */
export const gridFieldsOf = (fields: readonly Field[]) => {
  const keysLast = fields.toSorted((a, b) => Number(a.isPrimaryKey) - Number(b.isPrimaryKey));

  const filterFields: FilterField[] = keysLast.flatMap((field) =>
    field.filterVariant === null
      ? []
      : [
          {
            icon: iconOf(field),
            id: field.id,
            label: field.label,
            options: field.config.options ?? [],
            variant: field.filterVariant,
          },
        ],
  );

  const sortFields: SortField[] = keysLast.flatMap((field) =>
    field.sortable ? [{ icon: iconOf(field), id: field.id, label: field.label }] : [],
  );

  return { filterFields, sortFields };
};

export const useGridFields = (fields: readonly Field[]) =>
  useMemo(() => gridFieldsOf(fields), [fields]);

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
