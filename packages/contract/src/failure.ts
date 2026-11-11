import { z } from "zod";

import { PENDING_APPROVAL } from "./approval/approval-schema";
import { refusalReasonOf } from "./error-data";

/**
 * What a failed call means for its caller, sorted by the way back. `message` is safe to show a
 * person.
 * - missing: NOT_FOUND. It's gone.
 * - forbidden: FORBIDDEN, UNAUTHORIZED. Out of the caller's reach.
 * - invalid: BAD_REQUEST, SQL_ERROR. The ask itself is wrong.
 * - blocked: PRECONDITION_FAILED, PENDING_APPROVAL. Something in the app must change first.
 * - stale: CONFLICT, or a list-changed or table-changed reason. Read again, then retry.
 * - unconfirmed: a may-have-saved reason. The write may have been saved: check what it wrote before
 *   trying again, since another try could repeat it.
 * - transient: anything else (5xx, 429, timeouts, the network). Trying again may work.
 */
export type Failure =
  | { kind: "missing"; message: string }
  | { kind: "forbidden"; message: string }
  | { kind: "invalid"; message: string }
  | { kind: "blocked"; message: string }
  | { kind: "stale"; message: string }
  | { kind: "unconfirmed"; message: string }
  | { kind: "transient"; message: string };
export type RetryableFailure = Extract<Failure, { kind: "stale" | "transient" }>;
export type FinalFailure = Exclude<Failure, RetryableFailure>;

/** Why a read shows nothing: `retry` only where another try may answer differently. */
export type ReadFailure =
  | { failure: FinalFailure; kind: "unavailable" }
  | { failure: RetryableFailure; kind: "failed"; retry: () => void };

/** What ORPCError carries; `defined` keeps Node's `{ code: "ECONNREFUSED" }` errors out. */
const orpcError = z.object({
  code: z.string(),
  defined: z.boolean(),
  message: z.string(),
});

const KIND_BY_CODE: ReadonlyMap<string, Failure["kind"]> = new Map([
  ["NOT_FOUND", "missing"],
  ["FORBIDDEN", "forbidden"],
  ["UNAUTHORIZED", "forbidden"],
  ["BAD_REQUEST", "invalid"],
  ["SQL_ERROR", "invalid"],
  ["PRECONDITION_FAILED", "blocked"],
  [PENDING_APPROVAL, "blocked"],
  ["CONFLICT", "stale"],
]);

/** The service's own words for an internal error are for its logs, not a person. */
const TRANSIENT_MESSAGE = "This couldn't load. Trying again usually fixes it.";

/** Total: whatever was thrown has a kind. */
export const failureOf = (cause: unknown): Failure => {
  const parsed = orpcError.safeParse(cause);
  if (!parsed.success || parsed.data.code === "INTERNAL_SERVER_ERROR") {
    return { kind: "transient", message: TRANSIENT_MESSAGE };
  }
  const { code, message } = parsed.data;
  const reason = refusalReasonOf(cause);
  if (reason === "list-changed" || reason === "table-changed") {
    return { kind: "stale", message };
  }
  if (reason === "may-have-saved") {
    return { kind: "unconfirmed", message };
  }
  return { kind: KIND_BY_CODE.get(code) ?? "transient", message };
};

export const isRetryable = (failure: Failure): failure is RetryableFailure => {
  switch (failure.kind) {
    case "stale":
    case "transient": {
      return true;
    }
    case "missing":
    case "forbidden":
    case "invalid":
    case "blocked":
    case "unconfirmed": {
      return false;
    }
    default: {
      return failure satisfies never;
    }
  }
};
