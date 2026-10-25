/** `run` / `run_event` rows → contract DTOs (explicit projections: state, input and leases stay server-side). */
import type { Run, RunEvent } from "@repo/contract/plugin/plugin-schema";
import type { run, runEvent } from "@repo/db/drizzle-schema";

export type RunRow = typeof run.$inferSelect;
export type RunEventRow = typeof runEvent.$inferSelect;

export const toRun = (row: RunRow): Run => ({
  actionId: row.actionId,
  createdAt: row.createdAt.toISOString(),
  error: row.error,
  finishedAt: row.finishedAt?.toISOString() ?? null,
  id: row.id,
  objectId: row.objectId,
  pluginId: row.pluginId,
  progress: {
    done: row.progress.done,
    label: row.progress.label,
    total: row.progress.total,
  },
  result: row.result ?? null,
  startedAt: row.startedAt?.toISOString() ?? null,
  status: row.status,
  title: row.title,
});

export const toRunEvent = (row: RunEventRow): RunEvent => ({
  createdAt: row.createdAt.toISOString(),
  id: row.id,
  level: row.level,
  message: row.message,
});
