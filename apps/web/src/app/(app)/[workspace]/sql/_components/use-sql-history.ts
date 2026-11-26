"use client";

import { useIsHydrated } from "@base-ui/utils/hydration";
import { jsonFromText } from "@repo/contract/value/value-text";
import { readStored, writeStored } from "@repo/ui/lib/stored";
import { useState } from "react";
import { z } from "zod";

export const MAX_SQL_HISTORY = 50;

const historyEntrySchema = z.object({
  dataSource: z.string(),
  ranAt: z.iso.datetime(),
  sql: z.string(),
});

export type SqlHistoryEntry = z.infer<typeof historyEntrySchema>;

const historyKey = (workspace: string) => `dataembed:sql-history:${workspace}`;

const readHistory = (key: string) =>
  z
    .array(historyEntrySchema)
    .catch([])
    .parse(jsonFromText(readStored(key) ?? ""));

/** The newest first; running a statement again moves it to the top. */
export const withRan = (history: readonly SqlHistoryEntry[], entry: SqlHistoryEntry) => [
  entry,
  ...history
    .filter(({ dataSource, sql }) => dataSource !== entry.dataSource || sql !== entry.sql)
    .slice(0, MAX_SQL_HISTORY - 1),
];

/**
 * The statements this console ran, kept in this browser per workspace like the draft: empty until
 * hydrated, as on the server, then read from storage.
 */
export const useSqlHistory = (workspace: string) => {
  const key = historyKey(workspace);
  const hydrated = useIsHydrated();
  const [kept, setKept] = useState<readonly SqlHistoryEntry[] | null>(null);

  const keep = (next: readonly SqlHistoryEntry[]) => {
    setKept(next);
    writeStored(key, JSON.stringify(next));
  };

  return {
    history: kept ?? (hydrated ? readHistory(key) : []),
    record: (entry: SqlHistoryEntry) => {
      keep(withRan(readHistory(key), entry));
    },
  };
};
