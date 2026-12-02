import assert from "node:assert/strict";
import { test } from "node:test";

import type { Field } from "@repo/contract/field/field-schema";
import type { JsonValue } from "@repo/contract/value/value-schema";
import { jsonValueSchema } from "@repo/contract/value/value-schema";
import { makeField } from "@repo/plugin-sdk/testing";
import { z } from "zod";

import type { GridFieldTypes } from "./grid-fields.ts";
import { gridFieldsOf, groupCellUpdates } from "./grid-fields.ts";

const jsonOf = (cell: JsonValue) => {
  if (cell === "") {
    return null;
  }

  const parsed = z
    .string()
    .transform((text, context) => {
      try {
        return jsonValueSchema.parse(JSON.parse(text));
      } catch {
        context.addIssue({ code: "custom", message: "Not JSON" });

        return z.NEVER;
      }
    })
    .safeParse(cell);

  return parsed.data;
};

const TYPES: GridFieldTypes = {
  codecOf: (field) =>
    field.type === "json"
      ? {
          expected: { example: "{}", name: "JSON" },
          fromCell: jsonOf,
          toCell: (value) => JSON.stringify(value ?? null),
        }
      : undefined,
  iconOf: () => () => null,
};

const fieldNamed = (id: string, patch: Partial<Field> = {}) =>
  makeField({ id, slug: id, ...patch });

const byId = (...fields: Field[]) => new Map(fields.map((entry) => [entry.id, entry]));

test("groups cell writes into one update per record", () => {
  const { unreadable, updates } = groupCellUpdates(
    TYPES,
    [
      { columnId: "name", rowId: "r1", value: "Acme" },
      { columnId: "seen", rowId: "r1", value: "2026-03-04T08:00:00.000Z" },
      { columnId: "due", rowId: "r2", value: "2026-03-05" },
      { columnId: "seen", rowId: "r2", value: null },
    ],
    byId(fieldNamed("name"), fieldNamed("seen"), fieldNamed("due")),
  );

  assert.deepEqual(updates, [
    { recordId: "r1", values: { name: "Acme", seen: "2026-03-04T08:00:00.000Z" } },
    { recordId: "r2", values: { due: "2026-03-05", seen: null } },
  ]);
  assert.deepEqual(unreadable, []);
});

test("writes a JSON field's text as the JSON it holds, and leaves out text that isn't JSON", () => {
  const meta = fieldNamed("meta", { filterVariant: "none", type: "json" });

  const { unreadable, updates } = groupCellUpdates(
    TYPES,
    [
      { columnId: "meta", rowId: "r1", value: '{"plan":"pro","seats":3}' },
      { columnId: "meta", rowId: "r2", value: "" },
      { columnId: "meta", rowId: "r3", value: "{plan: pro" },
      { columnId: "name", rowId: "r3", value: "Acme" },
    ],
    byId(meta, fieldNamed("name")),
  );

  assert.deepEqual(updates, [
    { recordId: "r1", values: { meta: { plan: "pro", seats: 3 } } },
    { recordId: "r2", values: { meta: null } },
    { recordId: "r3", values: { name: "Acme" } },
  ]);
  assert.deepEqual(
    unreadable.map((cell) => [cell.field, cell.expected.name]),
    [[meta, "JSON"]],
  );
});

test("offers the filters and sorts the server takes, as each field says", () => {
  const { filterFields, sortFields } = gridFieldsOf(TYPES, [
    fieldNamed("name"),
    fieldNamed("meta", { filterVariant: "none", sortable: false, type: "json" }),
    fieldNamed("owner", { filterVariant: "none", sortable: false, type: "record_reference" }),
    fieldNamed("score", {
      filterVariant: "number",
      sortable: false,
      type: "acme/score",
    }),
    fieldNamed("gone", { missing: true, filterVariant: null, sortable: false }),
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

test("offers key fields last, so Add filter and Add sort start on another", () => {
  const { filterFields, sortFields } = gridFieldsOf(TYPES, [
    fieldNamed("id", { isPrimaryKey: true }),
    fieldNamed("name"),
    fieldNamed("email"),
  ]);

  assert.deepEqual(
    filterFields.map((field) => field.id),
    ["name", "email", "id"],
  );
  assert.deepEqual(
    sortFields.map((field) => field.id),
    ["name", "email", "id"],
  );
});

test("offers the fields of the records a reference points to, in its data source", () => {
  const company = fieldNamed("company", {
    config: { reference: { columns: ["company_id"], targetColumns: ["id"], targetObjectId: "o2" } },
    filterVariant: "none",
    type: "record_reference",
  });

  const companies = {
    fields: [
      fieldNamed("industry", { filterVariant: "select", label: "Industry", objectId: "o2" }),
      fieldNamed("profile", { filterVariant: "none", label: "Profile", type: "json" }),
      fieldNamed("secret", { hidden: true }),
    ],
    object: { dataSourceId: "s1", id: "o2" },
  };

  const { filterFields } = gridFieldsOf(TYPES, [fieldNamed("name"), company], {
    dataSourceId: "s1",
    schemas: [companies],
  });

  assert.deepEqual(
    filterFields.map((field) => [
      field.id,
      field.related,
      field.label,
      field.operators,
      field.takesPath,
    ]),
    [
      ["name", undefined, "name", undefined, undefined],
      ["company", undefined, "company", ["eq", "ne", "isEmpty", "isNotEmpty"], undefined],
      ["company", "industry", "company › Industry", undefined, undefined],
      ["company", "profile", "company › Profile", undefined, true],
    ],
  );

  const elsewhere = gridFieldsOf(TYPES, [company], { dataSourceId: "s2", schemas: [companies] });
  assert.deepEqual(
    elsewhere.filterFields.map((field) => field.related),
    [undefined],
  );
});
