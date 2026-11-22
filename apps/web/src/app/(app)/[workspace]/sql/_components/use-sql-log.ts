"use client";

import { useIsHydrated } from "@base-ui/utils/hydration";
import { jsonFromText } from "@repo/contract/value/value-text";
import { useState } from "react";
import { z } from "zod";

const MAX_SQL_LOG = 500;

const logEntrySchema = z.object({
  at: z.iso.datetime(),
  dataSource: z.string(),
  durationMs: z.number(),
  outcome: z.enum(["failed", "ran", "stopped"]),
  rows: z.number().nullable(),
  sql: z.string(),
  via: z.enum(["execute", "explain", "query"]),
});

/** One call the console sent: through which procedure, to which source, how long it took and how it ended. */
export type SqlLogEntry = z.infer<typeof logEntrySchema>;

const logKey = (workspace: string) => `dataembed:sql-log:${workspace}`;

const readSession = (key: string) => {
  try {
    return window.sessionStorage.getItem(key);
  } catch {
    return null;
  }
};

const writeSession = (key: string, value: string) => {
  try {
    window.sessionStorage.setItem(key, value);
  } catch {
    return false;
  }

  return true;
};

const readLog = (key: string) =>
  z
    .array(logEntrySchema)
    .catch([])
    .parse(jsonFromText(readSession(key) ?? ""));

const withLogged = (log: readonly SqlLogEntry[], entry: SqlLogEntry) => [
  entry,
  ...log.slice(0, MAX_SQL_LOG - 1),
];

/**
 * Every call this browser tab's console sent this session (it survives a reload, not a closed
 * tab): empty until hydrated, as on the server.
 */
export const useSqlLog = (workspace: string) => {
  const key = logKey(workspace);
  const hydrated = useIsHydrated();
  const [kept, setKept] = useState<readonly SqlLogEntry[] | null>(null);

  const record = (entry: SqlLogEntry) => {
    const next = withLogged(readLog(key), entry);
    setKept(next);
    writeSession(key, JSON.stringify(next));
  };

  const clear = () => {
    setKept([]);
    writeSession(key, "[]");
  };

  return { clear, log: kept ?? (hydrated ? readLog(key) : []), record };
};
