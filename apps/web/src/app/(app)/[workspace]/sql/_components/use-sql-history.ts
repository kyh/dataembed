"use client";

import { jsonFromText } from "@repo/contract/value/value-text";
import { useStored } from "@repo/ui/hooks/use-stored";
import { storedValue } from "@repo/ui/lib/stored";
import { z } from "zod";

export const MAX_SQL_HISTORY = 50;

const historyEntrySchema = z.object({
  dataSource: z.string(),
  ranAt: z.iso.datetime(),
  sql: z.string(),
});

export type SqlHistoryEntry = z.infer<typeof historyEntrySchema>;

const NO_HISTORY: readonly SqlHistoryEntry[] = [];

/** The newest first; running a statement again moves it to the top. */
export const withRan = (history: readonly SqlHistoryEntry[], entry: SqlHistoryEntry) => [
  entry,
  ...history
    .filter(({ dataSource, sql }) => dataSource !== entry.dataSource || sql !== entry.sql)
    .slice(0, MAX_SQL_HISTORY - 1),
];

const sqlHistoryOf = storedValue({
  keyOf: (workspace: string) => `dataembed:sql-history:${workspace}`,
  onServer: NO_HISTORY,
  parse: (text) =>
    z
      .array(historyEntrySchema)
      .readonly()
      .catch(NO_HISTORY)
      .parse(jsonFromText(text ?? "")),
  scope: "browser",
  text: (history) => JSON.stringify(history),
});

/**
 * The statements this console ran, kept in this browser per workspace like the draft, one list
 * for every window: empty while the server renders and the page hydrates, then read from storage.
 */
export const useSqlHistory = (workspace: string) => {
  const history = sqlHistoryOf(workspace);

  return {
    history: useStored(history),
    record: (entry: SqlHistoryEntry) => {
      history.update((kept) => withRan(kept, entry));
    },
  };
};
