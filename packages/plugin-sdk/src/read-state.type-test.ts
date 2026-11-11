// Compile-time only: typecheck compiles this and nothing runs it. Each `@ts-expect-error` marks code
// the compiler must refuse, so a line that compiles fails typecheck.
import type { ReadFailure } from "@repo/contract/failure";

import type { ReadFallbackProps } from "./app";
import type { ReadState } from "./read-state";

const retry = () => null;

export const gone: ReadFailure = {
  failure: { kind: "missing", message: "Gone" },
  kind: "unavailable",
};
export const down: ReadFailure = {
  failure: { kind: "transient", message: "Down" },
  kind: "failed",
  retry,
};

export const goneWithRetry: ReadFailure = {
  failure: { kind: "missing", message: "Gone" },
  kind: "unavailable",
  // @ts-expect-error -- another try at a final answer answers the same
  retry,
};

// @ts-expect-error -- a failed read carries only a failure worth retrying
export const failedButGone: ReadFailure = {
  failure: { kind: "missing", message: "Gone" },
  kind: "failed",
  retry,
};

// @ts-expect-error -- a failed read always offers its retry
export const failedWithoutRetry: ReadFailure = {
  failure: { kind: "transient", message: "Down" },
  kind: "failed",
};

const ready: ReadState<string> = { data: "Acme", kind: "ready" };

export const fallbackForReady: ReadFallbackProps = {
  // @ts-expect-error -- a ready read renders its data, never a fallback
  read: ready,
};
