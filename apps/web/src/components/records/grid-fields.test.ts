import assert from "node:assert/strict";
import { test } from "node:test";

import type { Attribute } from "@repo/contract/crm/attribute-schema";

import { gridFieldsOf, groupCellUpdates } from "./grid-fields";

const attribute = (id: string, patch: Partial<Attribute> = {}): Attribute => ({
  columnName: id,
  config: {},
  description: null,
  drift: "ok",
  filterVariant: "text",
  id,
  isArray: false,
  isHidden: false,
  isNullable: true,
  isPrimaryKey: false,
  isReadOnly: false,
  isSystem: false,
  label: id,
  objectId: "00000000-0000-4000-8000-000000000002",
  position: 0,
  slug: id,
  sortable: true,
  sourceType: "text",
  storage: "column",
  type: "text",
  writable: { create: true, update: true },
  ...patch,
});

const byId = (...attributes: Attribute[]) => new Map(attributes.map((entry) => [entry.id, entry]));

test("groups cell writes into one update per record", () => {
  const { unreadable, updates } = groupCellUpdates(
    [
      { columnId: "name", rowId: "r1", value: "Acme" },
      { columnId: "seen", rowId: "r1", value: "2026-03-04T08:00:00.000Z" },
      { columnId: "due", rowId: "r2", value: "2026-03-05" },
      { columnId: "seen", rowId: "r2", value: null },
    ],
    byId(attribute("name"), attribute("seen"), attribute("due")),
  );
  assert.deepEqual(updates, [
    { recordId: "r1", values: { name: "Acme", seen: "2026-03-04T08:00:00.000Z" } },
    { recordId: "r2", values: { due: "2026-03-05", seen: null } },
  ]);
  assert.deepEqual(unreadable, []);
});

test("writes a JSON field's text as the JSON it holds, and leaves out text that isn't JSON", () => {
  const meta = attribute("meta", { filterVariant: "none", type: "json" });
  const { unreadable, updates } = groupCellUpdates(
    [
      { columnId: "meta", rowId: "r1", value: '{"plan":"pro","seats":3}' },
      { columnId: "meta", rowId: "r2", value: "" },
      { columnId: "meta", rowId: "r3", value: "{plan: pro" },
      { columnId: "name", rowId: "r3", value: "Acme" },
    ],
    byId(meta, attribute("name")),
  );
  assert.deepEqual(updates, [
    { recordId: "r1", values: { meta: { plan: "pro", seats: 3 } } },
    { recordId: "r2", values: { meta: null } },
    { recordId: "r3", values: { name: "Acme" } },
  ]);
  assert.deepEqual(
    unreadable.map((cell) => [cell.attribute, cell.expected.name]),
    [[meta, "JSON"]],
  );
});

test("offers the filters and sorts the server takes, as each attribute says", () => {
  const { filterFields, sortFields } = gridFieldsOf([
    attribute("name"),
    attribute("meta", { filterVariant: "none", sortable: false, type: "json" }),
    attribute("owner", { filterVariant: "none", sortable: false, type: "record_reference" }),
    attribute("score", {
      filterVariant: "number",
      sortable: false,
      storage: "overlay",
      type: "acme/score",
    }),
    attribute("gone", { drift: "missing", filterVariant: null, sortable: false }),
  ]);
  assert.deepEqual(
    filterFields.map((field) => [field.id, field.variant]),
    [
      ["name", "text"],
      ["meta", "none"],
      ["owner", "none"],
      ["score", "number"],
    ],
  );
  assert.deepEqual(
    sortFields.map((field) => field.id),
    ["name"],
  );
});
