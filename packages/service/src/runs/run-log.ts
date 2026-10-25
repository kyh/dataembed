/** The run log (`run_event`): what a run did, written by the engine and by jobs (`run.log`). */
import { db } from "@repo/db/drizzle-client";
import { runEvent } from "@repo/db/drizzle-schema";

import type { RunLogLevel } from "../plugins/context";

const MAX_MESSAGE_CHARS = 2000;

/** Cuts a message to one line of at most `max` characters. */
export const oneLine = (text: string, max: number) => {
  const line = text.replaceAll(/\s+/gu, " ").trim();
  return line.length > max ? `${line.slice(0, max - 1)}…` : line;
};

/** Appends one entry to a run's log. */
export const appendRunEvent = async (
  organizationId: string,
  runId: string,
  level: RunLogLevel,
  message: string,
) => {
  await db
    .insert(runEvent)
    .values({ level, message: oneLine(message, MAX_MESSAGE_CHARS), organizationId, runId });
};
