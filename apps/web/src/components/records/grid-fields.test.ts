import assert from "node:assert/strict";
import { test } from "node:test";

import type { Attribute } from "@repo/contract/crm/attribute-schema";

import { groupCellUpdates } from "./grid-fields";

const attribute = (id: string, type: string): Attribute => ({
  columnName: id,
  config: {},
  description: null,
  drift: "ok",
  id,
  isArray: false,
  isHidden: false,
  isNullable: true,
  isPrimaryKey: false,
  isReadOnly: false,
  isSystem: false,
  label: id,
  objectId: "o",
  pgType: null,
  position: 0,
  slug: id,
  storage: "column",
  type,
});

// A pasted day is local midnight, so pin the zone (each test file runs in its own process).
process.env.TZ = "America/Los_Angeles";

test("groups a paste into one update per record, with pasted days as local midnight", () => {
  const byId = new Map([
    ["name", attribute("name", "text")],
    ["seen", attribute("seen", "timestamp")],
    ["due", attribute("due", "date")],
  ]);
  const updates = groupCellUpdates(
    [
      { columnId: "name", rowId: "r1", value: "Acme" },
      { columnId: "seen", rowId: "r1", value: "2026-03-04" },
      { columnId: "due", rowId: "r2", value: "2026-03-05" },
      { columnId: "seen", rowId: "r2", value: null },
    ],
    byId,
  );
  assert.deepEqual(updates, [
    { recordId: "r1", values: { name: "Acme", seen: "2026-03-04T08:00:00.000Z" } },
    { recordId: "r2", values: { due: "2026-03-05", seen: null } },
  ]);
});

test("keeps the time of day the date cell emits for a timestamp", () => {
  const byId = new Map([["seen", attribute("seen", "timestamp")]]);
  assert.deepEqual(
    groupCellUpdates([{ columnId: "seen", rowId: "r1", value: "2026-10-20T18:30:00.000Z" }], byId),
    [{ recordId: "r1", values: { seen: "2026-10-20T18:30:00.000Z" } }],
  );
});

test("takes a pasted day in daylight saving time at that day's offset", () => {
  const byId = new Map([["seen", attribute("seen", "timestamp")]]);
  assert.deepEqual(
    groupCellUpdates([{ columnId: "seen", rowId: "r1", value: "2026-10-15" }], byId),
    [{ recordId: "r1", values: { seen: "2026-10-15T07:00:00.000Z" } }],
  );
});
