/**
 * Test-only helpers for the plugin runtime and run engine suites (`*.test.ts` against a real
 * Postgres). Not imported by application code.
 */
import { setTimeout as sleep } from "node:timers/promises";

import type { ApiKeyScope } from "@repo/contract/ai/ai-schema";
import { db } from "@repo/db/drizzle-client";

import type { RunRow } from "../runs/run-dto";
import { createWorkspaceContext } from "../workspace/workspace-context";

/** Matches an `ORPCError` (or any error) with this `code`, for `assert.rejects`. */
export const hasCode = (code: string) => (error: Error) => "code" in error && error.code === code;

/** A workspace context acting as an API key with exactly these scopes. */
export const apiKeyWorkspace = (organizationId: string, scopes: ApiKeyScope[]) =>
  createWorkspaceContext({
    actor: { id: "00000000-0000-4000-8000-00000000a11c", name: "Test key", type: "api_key" },
    organizationId,
    scopes,
  });

/** Polls `check` until it returns a value (not null/undefined) or the timeout passes. */
export const waitFor = async <T>(
  check: () => Promise<T | null | undefined>,
  { intervalMs = 50, timeoutMs = 10_000 } = {},
): Promise<T> => {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const value = await check();
    if (value !== null && value !== undefined) {
      return value;
    }
    if (Date.now() > deadline) {
      throw new Error(`Timed out after ${timeoutMs} ms`);
    }
    await sleep(intervalMs);
  }
};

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
