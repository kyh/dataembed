import "../testing/test-env";

import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { AGENT_SESSION_ENDINGS } from "@repo/contract/agent/agent-schema";

import { phaseOf } from "./session-state";

const at = new Date("2026-01-02T03:04:05Z");

const row = (fields: Partial<Parameters<typeof phaseOf>[0]> = {}) =>
  ({
    cancelRequestedAt: null,
    deletedAt: null,
    endedAt: null,
    id: "session",
    status: "running",
    stopReason: null,
    ...fields,
  }) satisfies Parameters<typeof phaseOf>[0];

describe("a session's phase", () => {
  test("starting or working, with or without a cancel", () => {
    for (const cancelRequestedAt of [null, at]) {
      const cancelling = cancelRequestedAt !== null;
      assert.deepEqual(phaseOf(row({ cancelRequestedAt, status: "starting" })), {
        cancelling,
        phase: "starting",
      });

      for (const status of ["running", "idle"] as const) {
        assert.deepEqual(phaseOf(row({ cancelRequestedAt, status })), {
          cancelling,
          phase: "working",
        });
      }
    }
  });

  test("finished, with how and when it ended", () => {
    for (const status of ["ended", "failed"] as const) {
      for (const ending of AGENT_SESSION_ENDINGS) {
        assert.deepEqual(phaseOf(row({ endedAt: at, status, stopReason: ending })), {
          endedAt: at,
          ending,
          phase: "finished",
        });
      }
    }
  });

  test("retired over any status", () => {
    for (const status of ["starting", "running", "idle", "ended", "failed"] as const) {
      assert.deepEqual(
        phaseOf(row({ deletedAt: at, endedAt: at, status, stopReason: "endTurn" })),
        { phase: "retired" },
      );
    }
  });

  test("a finished row that doesn't say how it ended is refused", () => {
    assert.throws(() => phaseOf(row({ endedAt: at, status: "ended" })), /without saying how/u);
    assert.throws(
      () => phaseOf(row({ status: "failed", stopReason: "gone" })),
      /without saying how/u,
    );
  });
});
