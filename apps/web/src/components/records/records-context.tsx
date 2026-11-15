"use client";

import { createContext, useContext } from "react";

import type { FieldValueContext } from "@repo/plugin-sdk/contributions/field-type-app";

/** In context so the column definitions don't change whenever data does. */
export interface RecordsGridContextValue {
  /** One for every cell: it changes only with the object, the objects or the labels. */
  fieldContext: FieldValueContext;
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
