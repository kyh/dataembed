"use client";

import { createContext, useCallback, useContext, useMemo, useState } from "react";

import type { ReferenceLabels } from "@repo/contract/record/record-schema";
import type { FieldValueContext } from "@repo/plugin-sdk/contributions/field-type-app";

/** In context so the column definitions don't change whenever data does. */
export interface RecordsGridContextValue {
  /** One for every cell: it changes only with the object, the objects or the labels. */
  fieldContext: FieldValueContext;
  /** Records a label picked in a reference picker, so the chip shows it before a refetch. */
  rememberLabel: (targetObjectId: string, recordId: string, label: string) => void;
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

/** Plus labels picked since, so a newly linked record shows its name before the refetch. */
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
