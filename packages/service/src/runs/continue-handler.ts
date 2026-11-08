/**
 * The handler behind `POST /api/runs/:runId/continue`: the run engine's hand-off between
 * invocations. It checks the continuation bearer, schedules `driveRun` after the response and
 * answers 202 at once; the run itself is claimed with its lease, so a duplicate call is a no-op.
 */
import { z } from "zod";

import { scheduleBackground } from "../background";
import { isContinuationAuthorized } from "./continuation";
import { driveRun } from "./engine";

const runIdSchema = z.uuid();

const json = (status: number, body: { error?: string; ok: boolean }) =>
  Response.json(body, { headers: { "cache-control": "no-store" }, status });

export const continueRunHandler = (request: Request, runId: string): Response => {
  if (!runIdSchema.safeParse(runId).success) {
    return json(404, { error: "No such run.", ok: false });
  }
  if (!isContinuationAuthorized(request.headers, runId)) {
    return json(401, { error: "Not authorized to continue this run.", ok: false });
  }
  scheduleBackground(() => driveRun(runId), `continue run ${runId}`);
  return json(202, { ok: true });
};
