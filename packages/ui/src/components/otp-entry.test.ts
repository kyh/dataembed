import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { nextOtpEntry } from "./otp-entry.ts";
import type { OtpEntry, OtpEvent } from "./otp-entry.ts";

const run = (events: readonly OtpEvent<string>[], from: OtpEntry<string>) => {
  let entry = from;

  for (const event of events) {
    entry = nextOtpEntry(entry, event);
  }

  return entry;
};

const IDLE: OtpEntry<string> = { kind: "idle", value: "" };

describe("nextOtpEntry", () => {
  test("a typed code is checked, and a right one carries what it was accepted with", () => {
    assert.deepEqual(
      run(
        [
          { type: "typed", value: "123456" },
          { type: "submitted" },
          { accepted: "session", type: "answered" },
        ],
        IDLE,
      ),
      { accepted: "session", kind: "success", value: "123456" },
    );
  });

  test("a wrong code shows as an error, then clears to an empty idle entry", () => {
    const wrong = run(
      [
        { type: "typed", value: "000000" },
        { type: "submitted" },
        { accepted: null, type: "answered" },
      ],
      IDLE,
    );

    assert.deepEqual(wrong, { kind: "error", value: "000000" });
    assert.deepEqual(nextOtpEntry(wrong, { type: "cleared" }), IDLE);
  });

  test("typing while a code is checked is refused, and its answer still lands", () => {
    const verifying: OtpEntry<string> = { kind: "verifying", value: "123456" };

    assert.equal(nextOtpEntry(verifying, { type: "typed", value: "12345" }), verifying);
    assert.deepEqual(
      run(
        [
          { type: "typed", value: "12345" },
          { accepted: "session", type: "answered" },
        ],
        verifying,
      ),
      { accepted: "session", kind: "success", value: "123456" },
    );
  });

  test("an answer with nothing in flight is refused", () => {
    const idle: OtpEntry<string> = { kind: "idle", value: "123456" };
    const success: OtpEntry<string> = { accepted: "a", kind: "success", value: "123456" };

    assert.equal(nextOtpEntry(idle, { accepted: "session", type: "answered" }), idle);
    assert.equal(nextOtpEntry(success, { accepted: null, type: "answered" }), success);
  });

  test("a code is submitted only from idle", () => {
    const verifying: OtpEntry<string> = { kind: "verifying", value: "123456" };
    const error: OtpEntry<string> = { kind: "error", value: "123456" };

    assert.equal(nextOtpEntry(verifying, { type: "submitted" }), verifying);
    assert.equal(nextOtpEntry(error, { type: "submitted" }), error);
  });

  test("only a wrong code clears", () => {
    const idle: OtpEntry<string> = { kind: "idle", value: "12" };
    const verifying: OtpEntry<string> = { kind: "verifying", value: "123456" };
    const success: OtpEntry<string> = { accepted: "a", kind: "success", value: "123456" };

    assert.equal(nextOtpEntry(idle, { type: "cleared" }), idle);
    assert.equal(nextOtpEntry(verifying, { type: "cleared" }), verifying);
    assert.equal(nextOtpEntry(success, { type: "cleared" }), success);
  });
});
