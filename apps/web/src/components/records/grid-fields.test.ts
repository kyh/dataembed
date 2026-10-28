import assert from "node:assert/strict";
import { test } from "node:test";

import { groupCellUpdates } from "./grid-fields";

test("groups cell writes into one update per record", () => {
  const updates = groupCellUpdates([
    { columnId: "name", rowId: "r1", value: "Acme" },
    { columnId: "seen", rowId: "r1", value: "2026-03-04T08:00:00.000Z" },
    { columnId: "due", rowId: "r2", value: "2026-03-05" },
    { columnId: "seen", rowId: "r2", value: null },
  ]);
  assert.deepEqual(updates, [
    { recordId: "r1", values: { name: "Acme", seen: "2026-03-04T08:00:00.000Z" } },
    { recordId: "r2", values: { due: "2026-03-05", seen: null } },
  ]);
});
