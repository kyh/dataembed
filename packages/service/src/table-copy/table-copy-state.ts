import type { TableCopy } from "@repo/contract/table-copy/table-copy-schema";
import type { tableCopies } from "@repo/db/drizzle-schema";

type CopyRow = typeof tableCopies.$inferSelect;

/** How often a copy this server runs says it is still alive, rows streaming or not. */
export const COPY_HEARTBEAT_MS = 30_000;

const MINUTE_MS = 60 * 1000;

const SILENT_AFTER_MS = { bridged: 20 * MINUTE_MS, direct: 2 * MINUTE_MS } as const;

const INTERRUPTED = {
  bridged: `No word from the computer running it for ${SILENT_AFTER_MS.bridged / MINUTE_MS} minutes. If its bridge still runs, the copy goes on; else check the target before starting it again.`,
  direct:
    "It stopped before it said how it ended. Its transaction rolled back unless it had committed: check the target before starting it again.",
} as const;

/**
 * The one reading of a copy's row: its stored ending, or, while it runs, whether its runner went
 * silent past its window (a heartbeat for a copy this server runs, its bridge's for one on a
 * computer). `error` says why it failed, or what is known of an interrupted one.
 */
export const copyStateOf = (
  row: Pick<CopyRow, "createdAt" | "error" | "finishedAt" | "onBridge" | "progressAt">,
  now: Date,
) => {
  if (row.finishedAt !== null) {
    return (
      row.error === null
        ? { error: null, state: "succeeded" }
        : { error: row.error, state: "failed" }
    ) satisfies Pick<TableCopy, "error" | "state">;
  }

  const runner = row.onBridge === null ? "direct" : "bridged";
  const silentFor = now.getTime() - (row.progressAt ?? row.createdAt).getTime();

  return (
    silentFor > SILENT_AFTER_MS[runner]
      ? { error: INTERRUPTED[runner], state: "interrupted" }
      : { error: null, state: "running" }
  ) satisfies Pick<TableCopy, "error" | "state">;
};
