import type { JsonObject } from "@repo/contract/crm/value-schema";
import type { Run, RunEvent } from "@repo/contract/plugin/plugin-schema";

import { compactValue, LIST_TEXT_LIMIT } from "./compact";

/** A plugin run for a model: status, progress and outcome, without bookkeeping fields. */
export const compactRun = (run: Run): JsonObject => {
  const compact: JsonObject = {
    action: `${run.pluginId}/${run.actionId}`,
    id: run.id,
    progress: {
      done: run.progress.done,
      label: run.progress.label,
      total: run.progress.total,
    },
    status: run.status,
    title: run.title,
  };
  if (run.error) {
    compact.error = run.error;
  }
  if (run.result !== null) {
    compact.result = compactValue(run.result, LIST_TEXT_LIMIT);
  }
  if (run.finishedAt) {
    compact.finishedAt = run.finishedAt;
  }
  return compact;
};

export const compactRunEvent = (event: RunEvent): JsonObject => ({
  at: event.createdAt,
  level: event.level,
  message: event.message,
});
