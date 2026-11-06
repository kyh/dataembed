"use client";

import { useMemo } from "react";
import { iconComponent } from "@repo/ui/components/icon";

import type { Attribute } from "@repo/contract/crm/attribute-schema";
import type { JsonValue } from "@repo/contract/crm/value-schema";
import type { SortField } from "@repo/datagrid/components/data-grid/data-grid-sort-menu";
import type { CellUpdate } from "@repo/datagrid/lib/data-grid-types";
import { getTextCellValue } from "@repo/datagrid/lib/data-grid-values";
import type { FilterField } from "@repo/datagrid/lib/filter-utils";
import type { PluginTypeInfo } from "@/lib/attribute-types";
import { selectOptionsOf, typeIconOf } from "@/lib/attribute-types";
import { jsonFromText } from "@/lib/record-values";

import type { RecordUpdate } from "./use-record-list";

/**
 * The filter and sort menus' fields for an object's visible attributes: those the server filters
 * (`filterVariant`) and sorts (`sortable`) by.
 */
export const gridFieldsOf = (
  attributes: readonly Attribute[],
  pluginTypeInfo: (type: string) => PluginTypeInfo | null,
) => {
  const filterFields: FilterField[] = attributes.flatMap((attribute) =>
    attribute.filterVariant === null
      ? []
      : [
          {
            icon: iconComponent(typeIconOf(attribute.type, pluginTypeInfo(attribute.type))),
            id: attribute.id,
            label: attribute.label,
            options: selectOptionsOf(attribute),
            variant: attribute.filterVariant,
          },
        ],
  );
  const sortFields: SortField[] = attributes
    .filter((attribute) => attribute.sortable)
    .map((attribute) => ({
      icon: iconComponent(typeIconOf(attribute.type)),
      id: attribute.id,
      label: attribute.label,
    }));
  return { filterFields, sortFields };
};

export const useGridFields = (
  attributes: Attribute[],
  pluginTypeInfo: (type: string) => PluginTypeInfo | null,
) => useMemo(() => gridFieldsOf(attributes, pluginTypeInfo), [attributes, pluginTypeInfo]);

/** A cell's written value as its field stores it: a JSON field's text parsed (undefined: not JSON). */
const storedValueOf = (attribute: Attribute | undefined, value: JsonValue) =>
  attribute?.type === "json" ? jsonFromText(getTextCellValue(value)) : value;

/**
 * Grid cell writes grouped into one update per record. A JSON field's cell holds JSON text, which
 * is parsed into its value; cells whose text isn't JSON are left out and their fields named in
 * `notJson`.
 */
export const groupCellUpdates = (
  updates: CellUpdate[],
  attributesById: ReadonlyMap<string, Attribute>,
) => {
  const grouped = new Map<string, RecordUpdate>();
  const notJson = new Map<string, Attribute>();
  for (const update of updates) {
    const attribute = attributesById.get(update.columnId);
    const value = storedValueOf(attribute, update.value);
    if (value === undefined) {
      if (attribute) {
        notJson.set(attribute.id, attribute);
      }
      continue;
    }
    const entry = grouped.get(update.rowId) ?? { recordId: update.rowId, values: {} };
    entry.values[update.columnId] = value;
    grouped.set(update.rowId, entry);
  }
  return { notJson: [...notJson.values()], updates: [...grouped.values()] };
};
