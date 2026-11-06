import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { formatRelative } from "./format";

describe("formatRelative", () => {
  const now = Date.parse("2026-10-25T12:00:00Z");
  test("counts back in minutes, hours and days, then shows the date", () => {
    assert.equal(formatRelative("2026-10-25T11:59:30Z", now), "just now");
    assert.equal(formatRelative("2026-10-25T11:15:00Z", now), "45m ago");
    assert.equal(formatRelative("2026-10-25T07:00:00Z", now), "5h ago");
    assert.equal(formatRelative("2026-10-22T12:00:00Z", now), "3d ago");
    assert.equal(formatRelative("2026-09-01T12:00:00Z", now), "9/1/2026");
  });

  test("past a week, the date in the caller's own format", () => {
    assert.equal(
      formatRelative("2026-09-01T12:00:00Z", now, () => "the local date"),
      "the local date",
    );
    assert.equal(
      formatRelative("2026-10-22T12:00:00Z", now, () => "unused"),
      "3d ago",
    );
  });
});
