import { z } from "zod";

import { PENDING_APPROVAL } from "./approval/approval-schema.ts";
import { passwordAskOf, refusalReasonOf } from "./error-data.ts";

/**
 * What a failed call means for its caller, sorted by the way back. `message` is safe to show a
 * person.
 * - missing: NOT_FOUND. It's gone.
 * - forbidden: FORBIDDEN, UNAUTHORIZED. Out of the caller's reach.
 * - invalid: BAD_REQUEST, SQL_ERROR. The ask itself is wrong.
 * - blocked: PRECONDITION_FAILED, PENDING_APPROVAL. Something in the app must change first.
 * - needs_password: a local source's computer has no password for it, or its database refused the
 *   one kept there: someone gives it one (`dataSources.setPassword`), then reads again.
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
  | { dataSource: string; kind: "needs_password"; message: string }
  | { kind: "stale"; message: string }
  | { kind: "unconfirmed"; message: string }
  | { kind: "transient"; message: string };

export type RetryableFailure = Extract<Failure, { kind: "stale" | "transient" }>;

type FinalFailure = Exclude<Failure, RetryableFailure>;

/** Why a read shows nothing: `retry` only where another try may answer differently. */
export type ReadFailure =
  | { failure: FinalFailure; kind: "unavailable" }
  | { failure: RetryableFailure; kind: "failed"; retry: () => void };

const orpcError = z.object({
  code: z.string(),
  defined: z.boolean(),
  message: z.string(),
});

const KIND_BY_CODE: ReadonlyMap<string, Exclude<Failure["kind"], "needs_password">> = new Map([
  ["NOT_FOUND", "missing"],
  ["FORBIDDEN", "forbidden"],
  ["UNAUTHORIZED", "forbidden"],
  ["BAD_REQUEST", "invalid"],
  ["SQL_ERROR", "invalid"],
  ["PRECONDITION_FAILED", "blocked"],
  [PENDING_APPROVAL, "blocked"],
  ["CONFLICT", "stale"],
]);

const TRANSIENT_MESSAGE = "This couldn't load. Trying again usually fixes it.";

/** Total: whatever was thrown has a kind. */
export const failureOf: (cause: unknown) => Failure = (cause: unknown) => {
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

  const asked = passwordAskOf(cause)?.dataSource ?? null;

  if (asked !== null) {
    return { dataSource: asked, kind: "needs_password", message };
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
    case "needs_password":
    case "unconfirmed": {
      return false;
    }

    default: {
      return failure satisfies never;
    }
  }
};
