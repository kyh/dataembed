"use client";

import { createContext, useContext } from "react";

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
