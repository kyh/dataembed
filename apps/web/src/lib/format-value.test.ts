import assert from "node:assert/strict";
import { describe, test } from "node:test";

import type { Attribute } from "@repo/contract/crm/attribute-schema";
import { formatDateForDisplay } from "@repo/datagrid/lib/data-grid-values";

import { formatAttributeValue, formatAttributeValueForViewer } from "./format-value";
import { formatRelative } from "./format";
import { valueText } from "./record-values";

const attribute = (type: string, config: Attribute["config"] = {}): Attribute => ({
  columnName: "c",
  config,
  description: null,
  drift: "ok",
  filterVariant: "text",
  id: "00000000-0000-4000-8000-000000000001",
  isArray: false,
  isHidden: false,
  isNullable: true,
  isPrimaryKey: false,
  isReadOnly: false,
  isSystem: false,
  label: "Field",
  objectId: "00000000-0000-4000-8000-000000000002",
  position: 0,
  slug: "field",
  sortable: true,
  sourceType: null,
  storage: "column",
  type,
  writable: { create: true, update: true },
});

describe("formatAttributeValue", () => {
  test("formats money in the field's currency, numbers with separators", () => {
    assert.equal(
      formatAttributeValue(attribute("currency", { currency: "EUR" }), 1234.5),
      "€1,234.50",
    );
    assert.equal(formatAttributeValue(attribute("currency"), "2500"), "$2,500.00");
    assert.equal(formatAttributeValue(attribute("number"), 1_250_000), "1,250,000");
  });

  test("shows option labels for selects", () => {
    const options = [
      { color: "blue" as const, label: "Qualified", value: "qualified" },
      { color: "green" as const, label: "Won", value: "won" },
    ];
    assert.equal(formatAttributeValue(attribute("select", { options }), "won"), "Won");
    assert.equal(
      formatAttributeValue(attribute("multi_select", { options }), ["qualified", "other"]),
      "Qualified, other",
    );
  });

  test("pins dates to UTC so server and client agree", () => {
    assert.equal(formatAttributeValue(attribute("date"), "2026-01-31"), "1/31/2026");
    assert.equal(
      formatAttributeValue(attribute("timestamp"), "2026-01-31T09:30:00Z"),
      "Jan 31, 2026, 9:30 AM UTC",
    );
  });

  test("renders empties as empty and checkboxes as words", () => {
    assert.equal(formatAttributeValue(attribute("text"), null), "");
    assert.equal(formatAttributeValue(attribute("checkbox"), true), "Yes");
    assert.equal(formatAttributeValue(attribute("checkbox"), false), "No");
  });
});

describe("formatAttributeValueForViewer", () => {
  const instant = "2026-10-21T04:30:00.000Z";
  test("renders the pinned UTC text until hydrated, as the server did", () => {
    assert.equal(
      formatAttributeValueForViewer(attribute("timestamp"), instant, false),
      formatAttributeValue(attribute("timestamp"), instant),
    );
    assert.equal(
      formatAttributeValueForViewer(attribute("date"), "2026-10-15", false),
      formatAttributeValue(attribute("date"), "2026-10-15"),
    );
  });

  test("then dates read as the grid shows them, in the viewer's zone", () => {
    assert.equal(
      formatAttributeValueForViewer(attribute("timestamp"), instant, true),
      formatDateForDisplay(instant, { withTime: true }),
    );
    assert.equal(
      formatAttributeValueForViewer(attribute("date"), "2026-10-15", true),
      formatDateForDisplay("2026-10-15"),
    );
  });

  test("leaves everything else, and empty dates, to formatAttributeValue", () => {
    assert.equal(formatAttributeValueForViewer(attribute("number"), 1200, true), "1,200");
    assert.equal(formatAttributeValueForViewer(attribute("date"), null, true), "");
  });
});

describe("record values", () => {
  test("turns any JSON value into text", () => {
    assert.equal(valueText(["a", 1, true]), "a, 1, true");
    assert.equal(valueText({ a: 1 }), '{"a":1}');
    assert.equal(valueText(null), "");
  });
});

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
