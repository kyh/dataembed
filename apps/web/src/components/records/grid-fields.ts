"use client";

import { useCallback, useMemo, useState } from "react";
import { z } from "zod";

import type { Attribute } from "@repo/contract/crm/attribute-schema";
import type { JsonValue } from "@repo/contract/crm/value-schema";
import type { ReferenceLabels } from "@repo/contract/record/record-schema";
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

const textSchema = z.string();
const ISO_DATE = /^(?<year>\d{4})-(?<month>\d{2})-(?<day>\d{2})$/u;

/**
 * The value to store for a grid write. The date cell keeps a timestamp's time of day and emits a
 * full ISO instant, which passes through; a bare `YYYY-MM-DD` (pasted text) means local midnight,
 * the start of that day for the viewer.
 */
const toWriteValue = (attribute: Attribute | undefined, value: JsonValue): JsonValue => {
  if (attribute?.type !== "timestamp") {
    return value;
  }
  const parts = textSchema.safeParse(value).data?.match(ISO_DATE)?.groups;
  if (!parts?.year || !parts.month || !parts.day) {
    return value;
  }
  return new Date(Number(parts.year), Number(parts.month) - 1, Number(parts.day)).toISOString();
};

/** Grid cell writes grouped into one update per record, values ready for the record service. */
export const groupCellUpdates = (
  updates: CellUpdate[],
  attributesById: ReadonlyMap<string, Attribute>,
): RecordUpdate[] => {
  const grouped = new Map<string, RecordUpdate>();
  for (const update of updates) {
    const entry = grouped.get(update.rowId) ?? { recordId: update.rowId, values: {} };
    entry.values[update.columnId] = toWriteValue(attributesById.get(update.columnId), update.value);
    grouped.set(update.rowId, entry);
  }
  return [...grouped.values()];
};

/**
 * Reference labels from the loaded pages plus labels picked in reference pickers since, so a
 * newly linked record shows its name before the next refetch brings it.
 */
export const useReferenceLabels = (loaded: ReferenceLabels) => {
  const [picked, setPicked] = useState<ReferenceLabels>({});
  const labels = useMemo(() => {
    const merged: ReferenceLabels = { ...loaded };
    for (const [objectId, byRecord] of Object.entries(picked)) {
      merged[objectId] = { ...merged[objectId], ...byRecord };
    }
    return merged;
  }, [loaded, picked]);
  const remember = useCallback(
    (targetObjectId: string, recordId: string, label: string) =>
      setPicked((previous) => ({
        ...previous,
        [targetObjectId]: { ...previous[targetObjectId], [recordId]: label },
      })),
    [],
  );
  return { labels, remember };
};
