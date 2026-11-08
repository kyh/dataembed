import assert from "node:assert/strict";
import { describe, test } from "node:test";

import type { Attribute } from "@repo/contract/crm/attribute-schema";

import { autoMapColumns, cellValue, importTargets, rowsOf } from "./map-columns";

const attribute = (id: string, patch: Partial<Attribute> = {}): Attribute => ({
  columnName: id,
  config: {},
  description: null,
  drift: "ok",
  filterVariant: "text",
  hasDefault: false,
  id,
  isArray: false,
  isHidden: false,
  isNullable: true,
  isPrimaryKey: false,
  isReadOnly: false,
  label: id,
  objectId: "00000000-0000-4000-8000-000000000002",
  position: 0,
  slug: id,
  sortable: true,
  sourceType: "text",
  type: "text",
  writable: { create: true, update: true },
  ...patch,
});

const email = attribute("a-email", { columnName: "email_address", label: "Email", slug: "email" });
const name = attribute("a-name", { columnName: "full_name", label: "Full name", slug: "name" });
const tags = attribute("a-tags", { isArray: true, label: "Tags", sourceType: "_text" });
const extra = attribute("a-extra", { label: "Extra", sourceType: "jsonb" });
const created = attribute("a-created", {
  label: "Created",
  writable: { create: false, update: false },
});

describe("mapping a CSV's columns", () => {
  test("a header finds its field by label, slug or column, ignoring case and punctuation", () => {
    const targets = importTargets([email, name, tags, created]);
    assert.deepEqual(
      targets.map((target) => target.id),
      ["a-email", "a-name", "a-tags"],
      "a field nothing may write is no target",
    );
    assert.deepEqual(
      autoMapColumns(["E-mail", "FULL_NAME", "Notes", "tags", "Email"], targets),
      ["a-email", "a-name", null, "a-tags", null],
      "a field fills at most one column",
    );
  });

  test("a cell is text, a list or JSON as its field takes it; a blank one is left out", () => {
    assert.equal(cellValue(name, "  "), undefined);
    assert.equal(cellValue(name, "42"), "42");
    assert.equal(cellValue(name, "'=SUM(A1)"), "=SUM(A1)", "an export's formula guard comes off");
    assert.deepEqual(cellValue(tags, "red, blue,,green"), ["red", "blue", "green"]);
    assert.deepEqual(cellValue(tags, '["a, b", "c"]'), ["a, b", "c"]);
    assert.deepEqual(cellValue(extra, '{"plan":"pro"}'), { plan: "pro" });
    assert.equal(cellValue(extra, "not json"), "not json");
  });

  test("rows carry each mapped, non-blank cell by attribute id", () => {
    const rows = rowsOf(
      {
        headers: ["Email", "Name", "Ignored"],
        rows: [
          ["ann@example.com", "Ann", "x"],
          ["", "Bob", "y"],
        ],
      },
      ["a-email", "a-name", null],
      [email, name],
    );
    assert.deepEqual(rows, [
      { "a-email": "ann@example.com", "a-name": "Ann" },
      { "a-name": "Bob" },
    ]);
  });
});
