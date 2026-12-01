import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { formatPinnedDate } from "@repo/datagrid/lib/data-grid-values";

import { formatRelative } from "./format.ts";

describe("formatRelative", () => {
  const now = Date.parse("2026-10-25T12:00:00Z");
  const enUs = new Intl.RelativeTimeFormat("en-US", { style: "narrow" });
  const relative = (value: string) => formatRelative(value, now, formatPinnedDate, enUs);
  test("counts back in minutes, hours and days, then shows the date", () => {
    assert.equal(relative("2026-10-25T11:59:30Z"), "just now");
    assert.equal(relative("2026-10-25T11:15:00Z"), "45m ago");
    assert.equal(relative("2026-10-25T07:00:00Z"), "5h ago");
    assert.equal(relative("2026-10-22T12:00:00Z"), "3d ago");
    assert.equal(relative("2026-09-01T12:00:00Z"), "9/1/2026");
  });

  test("words the time ago in the locale's own way", () => {
    const de = new Intl.RelativeTimeFormat("de", { style: "narrow" });
    assert.equal(formatRelative("2026-10-25T11:15:00Z", now, formatPinnedDate, de), "vor 45 m");
  });

  test("past a week, the date in the caller's own format", () => {
    assert.equal(
      formatRelative("2026-09-01T12:00:00Z", now, () => "the local date", enUs),
      "the local date",
    );
    assert.equal(
      formatRelative("2026-10-22T12:00:00Z", now, () => "unused", enUs),
      "3d ago",
    );
  });
});
