import assert from "node:assert/strict";
import { describe, test } from "node:test";

import type { Attribute } from "@repo/contract/crm/attribute-schema";
import type { ViewColumn } from "@repo/contract/crm/view-schema";

import { boardOptions } from "../manifest";
import {
  boardColumnsOf,
  cardFieldChoices,
  cardFieldsOf,
  columnKeyOf,
  shownColumns,
  withFieldHidden,
  withGroupHidden,
} from "./columns";

const attribute = (id: string, extra: Partial<Attribute> = {}): Attribute => ({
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
  objectId: "deals",
  position: 0,
  slug: id,
  sortable: true,
  sourceType: "text",
  storage: "column",
  type: "text",
  writable: { create: true, update: true },
  ...extra,
});

const stage = attribute("stage", {
  config: {
    options: [
      { color: "gray", label: "Lead", value: "lead" },
      { color: "blue", label: "Proposal", value: "proposal" },
      { color: "green", label: "Won", value: "won" },
    ],
  },
  filterVariant: "select",
  label: "Stage",
  type: "select",
});

const options = boardOptions.parse({ groupBy: "stage" });

describe("board columns", () => {
  test("are the field's options in order, then the records holding none of them", () => {
    assert.deepEqual(
      boardColumnsOf(stage, options).map((column) => [column.label, column.value]),
      [
        ["Lead", "lead"],
        ["Proposal", "proposal"],
        ["Won", "won"],
        ["No Stage", null],
      ],
    );
  });

  test("leave out the hidden ones: an option by its value, No Stage by null", () => {
    const hidden = withGroupHidden(withGroupHidden(options, "won", true), null, true);
    assert.deepEqual(hidden.hiddenGroups, ["won", null]);
    assert.deepEqual(
      boardColumnsOf(stage, hidden).map((column) => column.value),
      ["lead", "proposal"],
    );
    const shownAgain = withGroupHidden(hidden, "won", false);
    assert.deepEqual(
      boardColumnsOf(stage, shownAgain).map((column) => column.value),
      ["lead", "proposal", "won"],
    );
  });

  test("hide empty columns only once their totals say so", () => {
    const columns = boardColumnsOf(stage, options);
    const totals = new Map<string | null, number | null>([
      ["lead", 2],
      ["proposal", 0],
      ["won", null],
      [null, 0],
    ]);
    const totalOf = (column: { value: string | null }) => totals.get(column.value) ?? null;
    assert.deepEqual(
      shownColumns(columns, { hideEmptyGroups: true }, totalOf).map((column) => column.value),
      ["lead", "won"],
    );
    assert.equal(shownColumns(columns, { hideEmptyGroups: false }, totalOf).length, 4);
  });

  test("have keys no option value can take", () => {
    assert.notEqual(columnKeyOf({ value: null }), columnKeyOf({ value: "\u0000none" }));
    assert.equal(columnKeyOf({ value: "won" }), "option:won");
  });
});

describe("card fields", () => {
  const name = attribute("name");
  const amount = attribute("amount", { type: "currency" });
  const owner = attribute("owner");
  const secret = attribute("secret", { isHidden: true });
  const created = attribute("created_at", { isSystem: true });
  const attributes = [name, stage, amount, owner, secret, created];

  test("follow the view's columns, then the rest, without the title, the group and hidden ones", () => {
    const fields = cardFieldsOf(
      {
        columns: [
          { attributeId: "owner", hidden: false },
          { attributeId: "amount", hidden: true },
        ],
      },
      attributes,
      "stage",
      "name",
    );
    assert.deepEqual(
      fields.map((field) => field.id),
      ["owner"],
    );
    assert.deepEqual(
      cardFieldsOf({ columns: [] }, attributes, "stage", "name").map((field) => field.id),
      ["amount", "owner"],
    );
  });

  test("show at most six", () => {
    const many = Array.from({ length: 9 }, (_, index) => attribute(`field${index}`));
    assert.equal(cardFieldsOf({ columns: [] }, many, "stage", null).length, 6);
  });

  describe("in the Fields menu", () => {
    const many = Array.from({ length: 9 }, (_, index) => attribute(`field${index}`));
    const menuOf = (columns: ViewColumn[]) =>
      cardFieldChoices(many, cardFieldsOf({ columns }, many, "stage", null), "stage", null);

    test("past the limit can't be ticked: a tick would change nothing", () => {
      const listed = many.map((field) => ({ attributeId: field.id, hidden: false }));
      const choices = menuOf(listed);
      assert.deepEqual(
        choices.filter((choice) => choice.checked).map((choice) => choice.attribute.id),
        ["field0", "field1", "field2", "field3", "field4", "field5"],
      );
      assert.deepEqual(
        choices.filter((choice) => choice.disabled).map((choice) => choice.attribute.id),
        ["field6", "field7", "field8"],
      );
    });

    test("past the limit can't push a shown field off either", () => {
      const seventh = menuOf([]).find((choice) => choice.attribute.id === "field6");
      assert.equal(seventh?.disabled, true);
    });

    test("under the limit can all be ticked, and a shown one can always be unticked", () => {
      const hidden = many.map((field, index) => ({ attributeId: field.id, hidden: index > 3 }));
      const choices = menuOf(hidden);
      assert.equal(choices.filter((choice) => choice.checked).length, 4);
      assert.equal(
        choices.some((choice) => choice.disabled),
        false,
      );
    });

    test("leave out what no card shows", () => {
      assert.deepEqual(
        cardFieldChoices(attributes, [], "stage", "name").map((choice) => choice.attribute.id),
        ["amount", "owner"],
      );
    });
  });

  test("hide and show in the view's columns, which the table shares", () => {
    const hidden = withFieldHidden([{ attributeId: "owner", hidden: false }], "amount", true);
    assert.deepEqual(hidden, [
      { attributeId: "owner", hidden: false },
      { attributeId: "amount", hidden: true },
    ]);
    assert.deepEqual(withFieldHidden(hidden, "amount", false)[1], {
      attributeId: "amount",
      hidden: false,
    });
  });
});
