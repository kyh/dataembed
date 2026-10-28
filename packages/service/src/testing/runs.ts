/**
 * Test-only: waiting for plugin runs (`*.test.ts` against a real Postgres). Not imported by
 * application code.
 */
import { db } from "@repo/db/drizzle-client";

import type { RunRow } from "../runs/run-dto";
import { waitFor } from "./timing";

const TERMINAL = new Set(["completed", "failed", "cancelled"]);

/** Waits until the run settles (completed, failed or cancelled) and returns its row. */
export const waitForSettledRun = (runId: string, timeoutMs = 15_000): Promise<RunRow> =>
  waitFor(
    async () => {
      const row = await db.query.run.findFirst({ where: { id: runId } });
      return row && TERMINAL.has(row.status) ? row : null;
    },
    { timeoutMs },
  );
