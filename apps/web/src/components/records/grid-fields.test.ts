import assert from "node:assert/strict";
import { test } from "node:test";

import type { Attribute } from "@repo/contract/crm/attribute-schema";
import { makeAttribute } from "@repo/plugin-sdk/testing";

import { gridFieldsOf, groupCellUpdates } from "./grid-fields";

const attribute = (id: string, patch: Partial<Attribute> = {}) =>
  makeAttribute({ id, slug: id, ...patch });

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

test("offers key fields last, so Add filter and Add sort start on another", () => {
  const { filterFields, sortFields } = gridFieldsOf([
    attribute("id", { isPrimaryKey: true }),
    attribute("name"),
    attribute("email"),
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
  const company = attribute("company", {
    config: { reference: { columns: ["company_id"], targetColumns: ["id"], targetObjectId: "o2" } },
    filterVariant: "none",
    type: "record_reference",
  });

  const companies = {
    attributes: [
      attribute("industry", { filterVariant: "select", label: "Industry", objectId: "o2" }),
      attribute("profile", { filterVariant: "none", label: "Profile", type: "json" }),
      attribute("secret", { isHidden: true }),
    ],
    object: { dataSourceId: "s1", id: "o2" },
  };

  const { filterFields } = gridFieldsOf([attribute("name"), company], {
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

  const elsewhere = gridFieldsOf([company], { dataSourceId: "s2", schemas: [companies] });
  assert.deepEqual(
    elsewhere.filterFields.map((field) => field.related),
    [undefined],
  );
});
