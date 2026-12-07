import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { copyStateOf } from "./table-copy-state.ts";

type CopyRowState = Parameters<typeof copyStateOf>[0];

const NOW = new Date("2026-12-04T12:00:00.000Z");
const minutesAgo = (minutes: number) => new Date(NOW.getTime() - minutes * 60 * 1000);

const ON_BRIDGE = {
  actor: { id: "user-1", kind: "user", name: "Kim" },
  agentSessionId: null,
  statements: [],
} satisfies CopyRowState["onBridge"];

const running = (overrides: Partial<CopyRowState> = {}) =>
  ({
    createdAt: minutesAgo(0),
    error: null,
    finishedAt: null,
    onBridge: null,
    progressAt: null,
    ...overrides,
  }) satisfies CopyRowState;

describe("copyStateOf", () => {
  test("a copy just started runs", () => {
    assert.deepEqual(copyStateOf(running(), NOW), { error: null, state: "running" });
  });

  test("a copy this server runs is interrupted 2 minutes after its last word, and says what is known", () => {
    assert.equal(copyStateOf(running({ createdAt: minutesAgo(1) }), NOW).state, "running");

    const silent = copyStateOf(
      running({ createdAt: minutesAgo(30), progressAt: minutesAgo(3) }),
      NOW,
    );

    assert.equal(silent.state, "interrupted");
    assert.match(silent.error ?? "", /check the target/u);
  });

  test("its last progress, not its start, is its last word", () => {
    assert.equal(
      copyStateOf(running({ createdAt: minutesAgo(30), progressAt: minutesAgo(1) }), NOW).state,
      "running",
    );
  });

  test("a copy on a computer gets 20 minutes of its bridge's silence", () => {
    assert.equal(
      copyStateOf(running({ createdAt: minutesAgo(5), onBridge: ON_BRIDGE }), NOW).state,
      "running",
    );

    const silent = copyStateOf(running({ createdAt: minutesAgo(21), onBridge: ON_BRIDGE }), NOW);

    assert.equal(silent.state, "interrupted");
    assert.match(silent.error ?? "", /If its bridge still runs/u);
  });

  test("an ended copy reads as it ended, however old", () => {
    assert.deepEqual(
      copyStateOf(running({ createdAt: minutesAgo(600), finishedAt: minutesAgo(590) }), NOW),
      { error: null, state: "succeeded" },
    );
    assert.deepEqual(
      copyStateOf(
        running({ createdAt: minutesAgo(600), error: "Nothing was copied: no", finishedAt: NOW }),
        NOW,
      ),
      { error: "Nothing was copied: no", state: "failed" },
    );
  });
});
