import { z } from "zod";

import type { PluginContext, PluginEventMap } from "@repo/plugin-sdk/server";

import { aiConfigOf } from "./config";
import type { FillJobInput } from "./fill/job";
import { FILL_JOB_ID } from "./fill/job";

/**
 * Auto-fill runs started per workspace per minute. A bulk import creating thousands of records
 * would otherwise start thousands of runs; records past the cap stay empty, and "Fill AI
 * column" (only empty cells) catches them up.
 */
export const AUTO_RUN_LIMIT_PER_MINUTE = 30;

const WINDOW_KEY = "auto-run-window";
const windowSchema = z.object({ count: z.number().int(), minute: z.number().int() });

/**
 * Claims one auto-run slot in the current minute, tracked in plugin kv. Read-then-write, so a
 * burst of concurrent events can overshoot the cap slightly; it bounds floods, not exact counts.
 */
export const takeAutoRunSlot = async (
  kv: PluginContext["kv"],
  now: number = Date.now(),
): Promise<boolean> => {
  const minute = Math.floor(now / 60_000);
  const stored = windowSchema.safeParse(await kv.get(WINDOW_KEY));
  const count = stored.success && stored.data.minute === minute ? stored.data.count : 0;
  if (count >= AUTO_RUN_LIMIT_PER_MINUTE) {
    return false;
  }
  await kv.set(WINDOW_KEY, { count: count + 1, minute });
  return true;
};

/**
 * `record.created`: fills the object's auto-run AI attributes for the new record in one run.
 * Quietly does nothing when AI isn't configured; logs when the flood cap drops a record.
 *
 * Idempotent on the event (record events are delivered at least once): the run is started with
 * the event's id as its key, so a redelivered event returns the run its first delivery started
 * and starts nothing. That start is all it does to the record: the run marks each cell `running`
 * as it fills it (no `queued` marks first, which a late redelivery would put back over the run's
 * results). A redelivery may take one more slot of the flood cap.
 */
export const autoRunOnCreate = async ({
  ctx,
  event,
}: {
  ctx: PluginContext;
  event: PluginEventMap["record.created"];
}): Promise<void> => {
  const schema = await ctx.objects.get(event.object.id);
  const attributeIds =
    schema?.attributes
      .filter((attribute) => aiConfigOf(attribute)?.autoRun === true)
      .map((attribute) => attribute.id) ?? [];
  if (attributeIds.length === 0 || !(await ctx.ai.model())) {
    return;
  }
  if (!(await takeAutoRunSlot(ctx.kv))) {
    ctx.log.warn(
      `ai-enrich: auto-fill cap (${AUTO_RUN_LIMIT_PER_MINUTE}/min) reached; record ${event.recordId} left empty`,
    );
    return;
  }

  const input: FillJobInput = {
    attributeIds,
    object: event.object.id,
    onlyEmpty: false,
    recordIds: [event.recordId],
  };
  await ctx.runs.start({
    input,
    jobId: FILL_JOB_ID,
    key: event.eventId,
    objectId: event.object.id,
    title: `Fill AI attributes for a new ${event.object.labelSingular.toLowerCase()}`,
  });
};
