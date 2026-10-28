"use client";

import { useMemo } from "react";

import type { Attribute } from "@repo/contract/crm/attribute-schema";
import type { SortField } from "@repo/datagrid/components/data-grid/data-grid-sort-menu";
import type { CellUpdate } from "@repo/datagrid/lib/data-grid-types";
import type { FilterField } from "@repo/datagrid/lib/filter-utils";
import { getAppIcon } from "@/components/app/app-icon";
import type { PluginTypeInfo } from "@/lib/attribute-types";
import { filterVariantOf, isSortable, selectOptionsOf, typeIconOf } from "@/lib/attribute-types";

import type { RecordUpdate } from "./use-record-list";

/** The filter and sort menus' fields for an object's visible attributes. */
export const useGridFields = (
  attributes: Attribute[],
  pluginTypeInfo: (type: string) => PluginTypeInfo | null,
) =>
  useMemo(() => {
    const filterFields: FilterField[] = attributes.map((attribute) => ({
      icon: getAppIcon(typeIconOf(attribute.type, pluginTypeInfo(attribute.type))),
      id: attribute.id,
      label: attribute.label,
      options: selectOptionsOf(attribute),
      variant: filterVariantOf(attribute),
    }));
    const sortFields: SortField[] = attributes.filter(isSortable).map((attribute) => ({
      icon: getAppIcon(typeIconOf(attribute.type)),
      id: attribute.id,
      label: attribute.label,
    }));
    return { filterFields, sortFields };
  }, [attributes, pluginTypeInfo]);

/** Grid cell writes grouped into one update per record. */
export const groupCellUpdates = (updates: CellUpdate[]): RecordUpdate[] => {
  const grouped = new Map<string, RecordUpdate>();
  for (const update of updates) {
    const entry = grouped.get(update.rowId) ?? { recordId: update.rowId, values: {} };
    entry.values[update.columnId] = update.value;
    grouped.set(update.rowId, entry);
  }
  return [...grouped.values()];
};
