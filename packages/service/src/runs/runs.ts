/**
 * Runs as the API sees them: list (newest first, keyset-paged), get with its log, cancel.
 * Reading a run also recovers it: an unfinished run nobody is driving (its lease expired, or it
 * was never picked up) is re-kicked, so work resumes after a crash as soon as someone looks.
 */
import type { Run, RunEvent, RunStatus } from "@repo/contract/plugin/plugin-schema";
import { and, desc, eq, inArray, isNull, lt, or, sql } from "@repo/db";
import { db } from "@repo/db/drizzle-client";
import { run, runEvent } from "@repo/db/drizzle-schema";
import { z } from "zod";

import { badRequest, notFound } from "../crm/errors";
import { requireObjectRow } from "../crm/metadata";
import type { WorkspaceContext } from "../workspace/workspace-context";
import { assertScope } from "../workspace/workspace-context";
import { scheduleBackground } from "./background";
import type { EngineOptions } from "./engine";
import { cleanUpCancelledRun, recoverStaleRuns } from "./engine";
import { toRun, toRunEvent } from "./run-dto";
import { appendRunEvent } from "./run-log";

/** The log returned with a run: its latest entries, oldest first. */
const MAX_EVENTS = 200;

const cursorSchema = z.tuple([z.string().min(1), z.uuid()]);

const encodeCursor = (createdAt: string, id: string) =>
  Buffer.from(JSON.stringify([createdAt, id])).toString("base64url");

const decodeCursor = (cursor: string) => {
  try {
    return cursorSchema.parse(JSON.parse(Buffer.from(cursor, "base64url").toString("utf-8")));
  } catch {
    throw badRequest("Invalid cursor.");
  }
};

export interface ListRunsInput {
  cursor?: string;
  limit: number;
  /** Object id or slug. */
  object?: string;
  status?: RunStatus;
}

/** The workspace's runs, newest first; `nextCursor` pages further back. */
export const listRuns = async (
  workspace: WorkspaceContext,
  input: ListRunsInput,
  options: EngineOptions = {},
): Promise<{ nextCursor: string | null; runs: Run[] }> => {
  assertScope(workspace, "plugins:run");
  const { organizationId } = workspace;
  const object = input.object ? await requireObjectRow(db, organizationId, input.object) : null;
  const after = input.cursor ? decodeCursor(input.cursor) : null;
  const rows = await db
    .select({ cursorAt: sql<string>`${run.createdAt}::text`, row: run })
    .from(run)
    .where(
      and(
        eq(run.organizationId, organizationId),
        object ? eq(run.objectId, object.id) : undefined,
        input.status ? eq(run.status, input.status) : undefined,
        after
          ? sql`(${run.createdAt}, ${run.id}) < (${after[0]}::timestamptz, ${after[1]}::uuid)`
          : undefined,
      ),
    )
    .orderBy(desc(run.createdAt), desc(run.id))
    .limit(input.limit + 1);
  const page = rows.slice(0, input.limit);
  const last = page.at(-1);
  recoverStaleRuns(
    page.map((entry) => entry.row),
    options,
  );
  return {
    nextCursor: rows.length > input.limit && last ? encodeCursor(last.cursorAt, last.row.id) : null,
    runs: page.map((entry) => toRun(entry.row)),
  };
};

const requireRunRow = async (organizationId: string, id: string) => {
  const row = await db.query.run.findFirst({ where: { id, organizationId } });
  if (!row) {
    throw notFound("No such run in this workspace.");
  }
  return row;
};

/** A run with its latest log entries. */
export const getRun = async (
  workspace: WorkspaceContext,
  id: string,
  options: EngineOptions = {},
): Promise<{ events: RunEvent[]; run: Run }> => {
  assertScope(workspace, "plugins:run");
  const row = await requireRunRow(workspace.organizationId, id);
  const events = await db
    .select()
    .from(runEvent)
    .where(and(eq(runEvent.organizationId, workspace.organizationId), eq(runEvent.runId, id)))
    .orderBy(desc(runEvent.createdAt), desc(runEvent.id))
    .limit(MAX_EVENTS);
  recoverStaleRuns([row], options);
  return { events: events.toReversed().map(toRunEvent), run: toRun(row) };
};

/**
 * Cancels a run. A queued run nobody has picked up is cancelled at once (its job still gets one
 * clean-up step); a running one is asked to stop and ends at the engine's next step boundary.
 * Work already written is kept. Cancelling a finished run changes nothing.
 */
export const cancelRun = async (
  workspace: WorkspaceContext,
  id: string,
  options: EngineOptions = {},
): Promise<{ run: Run }> => {
  assertScope(workspace, "plugins:run");
  const { organizationId } = workspace;
  const own = and(eq(run.organizationId, organizationId), eq(run.id, id));
  const [unstarted] = await db
    .update(run)
    .set({
      cancelRequestedAt: sql`now()`,
      finishedAt: sql`now()`,
      leaseToken: null,
      leaseUntil: null,
      status: "cancelled",
    })
    .where(
      and(
        own,
        eq(run.status, "queued"),
        or(isNull(run.leaseUntil), lt(run.leaseUntil, sql`now()`)),
      ),
    )
    .returning();
  if (unstarted) {
    await appendRunEvent(organizationId, id, "info", `Cancelled by ${workspace.actor.name}.`);
    scheduleBackground(() => cleanUpCancelledRun(unstarted, options), `clean up run ${id}`);
    return { run: toRun(unstarted) };
  }
  const [requested] = await db
    .update(run)
    .set({ cancelRequestedAt: sql`coalesce(${run.cancelRequestedAt}, now())` })
    .where(and(own, inArray(run.status, ["queued", "running"])))
    .returning();
  if (requested) {
    await appendRunEvent(
      organizationId,
      id,
      "info",
      `Cancellation requested by ${workspace.actor.name}.`,
    );
    recoverStaleRuns([requested], options);
    return { run: toRun(requested) };
  }
  return { run: toRun(await requireRunRow(organizationId, id)) };
};
