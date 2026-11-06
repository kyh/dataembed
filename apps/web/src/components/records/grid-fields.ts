"use client";

import { useMemo } from "react";
import { iconComponent } from "@repo/ui/components/icon";

import type { Attribute } from "@repo/contract/crm/attribute-schema";
import type { SortField } from "@repo/datagrid/components/data-grid/data-grid-sort-menu";
import type { CellUpdate } from "@repo/datagrid/lib/data-grid-types";
import type { FilterField } from "@repo/datagrid/lib/filter-utils";
import type { FieldGridBinding } from "@repo/plugin-sdk/contributions/field-type-app";
import { appRegistry } from "@/plugins/registry";

import type { RecordUpdate } from "./use-record-list";

/** An attribute's icon in the grid's menus: its type's, or a box for a type this build lacks. */
const iconOf = (attribute: Attribute) =>
  iconComponent(appRegistry.fieldType(attribute.type)?.declaration.icon);

/**
 * The filter and sort menus' fields for an object's visible attributes: those the server filters
 * (`filterVariant`) and sorts (`sortable`) by.
 */
export const gridFieldsOf = (attributes: readonly Attribute[]) => {
  const filterFields: FilterField[] = attributes.flatMap((attribute) =>
    attribute.filterVariant === null
      ? []
      : [
          {
            icon: iconOf(attribute),
            id: attribute.id,
            label: attribute.label,
            options: attribute.config.options ?? [],
            variant: attribute.filterVariant,
          },
        ],
  );
  const sortFields: SortField[] = attributes
    .filter((attribute) => attribute.sortable)
    .map((attribute) => ({ icon: iconOf(attribute), id: attribute.id, label: attribute.label }));
  return { filterFields, sortFields };
};

export const useGridFields = (attributes: readonly Attribute[]) =>
  useMemo(() => gridFieldsOf(attributes), [attributes]);

/** What a cell couldn't be read as: its field, and what the field takes. */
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
