"use client";

import { createContext, useCallback, useContext, useMemo, useState } from "react";

import type { Attribute } from "@repo/contract/crm/attribute-schema";
import type { CrmObject } from "@repo/contract/object/object-schema";
import type { ReferenceLabels } from "@repo/contract/record/record-schema";

/**
 * What the grid's custom cells need beyond the row: other objects (for reference links), the
 * labels of referenced records, and how to run a plugin cell. Kept in context so the column
 * definitions don't change whenever data does.
 */
export interface RecordsGridContextValue {
  object: CrmObject;
  objectsById: ReadonlyMap<string, CrmObject>;
  referenceLabels: ReferenceLabels;
  /** Records a label picked in a reference picker, so the chip shows it before a refetch. */
  rememberLabel: (targetObjectId: string, recordId: string, label: string) => void;
  /** Queues a plugin field type's cell action for one cell; null when it has none. */
  runCell: (attribute: Attribute, recordId: string) => (() => void) | null;
}

const RecordsGridContext = createContext<RecordsGridContextValue | null>(null);

export const RecordsGridProvider = RecordsGridContext;

export const useRecordsGrid = (): RecordsGridContextValue => {
  const value = useContext(RecordsGridContext);
  if (!value) {
    throw new Error("useRecordsGrid must be used inside a records grid");
  }
  return value;
};

/** The label of a referenced record, falling back to its id. */
export const referenceLabelOf = (
  labels: ReferenceLabels,
  targetObjectId: string,
  recordId: string,
): string => labels[targetObjectId]?.[recordId] ?? recordId;

/**
 * Reference labels as loaded plus labels picked in reference pickers since, so a newly linked
 * record shows its name before the next refetch brings it.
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
