"use client";

import { jsonFromText } from "@repo/contract/value/value-text";
import { useStored } from "@repo/ui/hooks/use-stored";
import { storedValue } from "@repo/ui/lib/stored";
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

const NO_LOG: readonly SqlLogEntry[] = [];

const sqlLogOf = storedValue({
  area: "session",
  keyOf: (workspace: string) => `dataembed:sql-log:${workspace}`,
  onServer: NO_LOG,
  parse: (text) =>
    z
      .array(logEntrySchema)
      .readonly()
      .catch(NO_LOG)
      .parse(jsonFromText(text ?? "")),
  scope: "window",
  text: (log) => JSON.stringify(log),
});

const withLogged = (log: readonly SqlLogEntry[], entry: SqlLogEntry) => [
  entry,
  ...log.slice(0, MAX_SQL_LOG - 1),
];

/**
 * Every call this browser tab's console sent this session (it survives a reload, not a closed
 * tab): empty while the server renders and the page hydrates.
 */
export const useSqlLog = (workspace: string) => {
  const log = sqlLogOf(workspace);

  return {
    clear: () => {
      log.update(() => NO_LOG);
    },
    log: useStored(log),
    record: (entry: SqlLogEntry) => {
      log.update((kept) => withLogged(kept, entry));
    },
  };
};
