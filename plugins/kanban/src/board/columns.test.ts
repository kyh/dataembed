import assert from "node:assert/strict";
import { describe, test } from "node:test";

import type { Field } from "@repo/contract/field/field-schema";
import { SELECT_OPTIONS_MAX } from "@repo/contract/field/field-schema";
import type { ViewColumn } from "@repo/contract/view/view-schema";
import { makeField } from "@repo/plugin-sdk/testing";

import { boardOptions } from "../manifest.ts";
import {
  allColumnsOf,
  boardColumnsOf,
  cardFieldChoices,
  cardFieldsOf,
  columnKeyOf,
  MAX_BOARD_COLUMNS,
  shownColumns,
  withFieldHidden,
  withGroupBy,
  withGroupHidden,
} from "./columns.ts";

const fieldNamed = (id: string, extra: Partial<Field> = {}) =>
  makeField({ id, objectId: "deals", slug: id, ...extra });

const stage = fieldNamed("stage", {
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
      boardColumnsOf(stage, options).columns.map((column) => [column.label, column.value]),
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
      boardColumnsOf(stage, hidden).columns.map((column) => column.value),
      ["lead", "proposal"],
    );
    const shownAgain = withGroupHidden(hidden, "won", false);
    assert.deepEqual(
      boardColumnsOf(stage, shownAgain).columns.map((column) => column.value),
      ["lead", "proposal", "won"],
    );
  });

  test("can all be hidden, however many options the field holds", () => {
    const widest = fieldNamed("region", {
      config: {
        options: Array.from({ length: SELECT_OPTIONS_MAX }, (_, index) => ({
          color: "gray" as const,
          label: `Region ${index}`,
          value: `region-${index}`,
        })),
      },
      type: "select",
    });

    let allHidden = boardOptions.parse({ groupBy: "region" });

    for (const column of allColumnsOf(widest)) {
      allHidden = withGroupHidden(allHidden, column.value, true);
    }

    assert.equal(allHidden.hiddenGroups.length, SELECT_OPTIONS_MAX + 1);
    assert.ok(boardOptions.safeParse(allHidden).success);
  });

  test("start all shown on a new group-by field, whichever way it was picked", () => {
    const hidden = { ...withGroupHidden(options, null, true), hideEmptyGroups: true };
    assert.deepEqual(withGroupBy(hidden, "status"), {
      groupBy: "status",
      hiddenGroups: [],
      hideEmptyGroups: true,
    });
    assert.deepEqual(withGroupBy(null, "status"), { groupBy: "status", hiddenGroups: [] });
  });

  test("hide empty columns only once their totals say so", () => {
    const { columns } = boardColumnsOf(stage, options);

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

  test("past the cap are the first options and No Stage, flagged capped", () => {
    const many = fieldNamed("phase", {
      config: {
        options: Array.from({ length: MAX_BOARD_COLUMNS + 2 }, (_, index) => ({
          color: "gray",
          label: `Phase ${index}`,
          value: `phase${index}`,
        })),
      },
      filterVariant: "select",
      label: "Phase",
      type: "select",
    });

    const board = boardColumnsOf(many, options);
    assert.equal(board.capped, true);
    assert.equal(board.columns.length, MAX_BOARD_COLUMNS + 1);
    assert.equal(board.columns.at(-2)?.value, `phase${MAX_BOARD_COLUMNS - 1}`);
    assert.equal(board.columns.at(-1)?.value, null);
    assert.equal(boardColumnsOf(stage, options).capped, false);
    const hiddenPastCap = withGroupHidden(withGroupHidden(options, "phase0", true), "phase1", true);
    assert.equal(boardColumnsOf(many, hiddenPastCap).capped, false, "hidden ones don't count");
  });

  test("have keys no option value can take", () => {
    assert.notEqual(columnKeyOf({ value: null }), columnKeyOf({ value: "\u0000none" }));
    assert.equal(columnKeyOf({ value: "won" }), "option:won");
  });
});

describe("card fields", () => {
  const name = fieldNamed("name");
  const amount = fieldNamed("amount", { type: "currency" });
  const owner = fieldNamed("owner");
  const secret = fieldNamed("secret", { hidden: true });
  const key = fieldNamed("id", { isPrimaryKey: true });
  const fields = [name, stage, amount, owner, secret, key];

  test("follow the view's columns, then the rest, without the title, the group and hidden ones", () => {
    const cardFields = cardFieldsOf(
      {
        columns: [
          { field: "owner", hidden: false },
          { field: "amount", hidden: true },
        ],
      },
      fields,
      "stage",
      "name",
    );

    assert.deepEqual(
      cardFields.map((field) => field.id),
      ["owner"],
    );
    assert.deepEqual(
      cardFieldsOf({ columns: [] }, fields, "stage", "name").map((field) => field.id),
      ["amount", "owner"],
    );
  });

  describe("in the Fields menu", () => {
    const many = Array.from({ length: 9 }, (_, index) => fieldNamed(`field${index}`));

    const menuOf = (columns: ViewColumn[]) =>
      cardFieldChoices(many, cardFieldsOf({ columns }, many, "stage", null), "stage", null);

    test("past the limit can't be ticked: a tick would change nothing", () => {
      const listed = many.map((field) => ({ field: field.id, hidden: false }));
      const choices = menuOf(listed);
      assert.deepEqual(
        choices.filter((choice) => choice.checked).map((choice) => choice.field.id),
        ["field0", "field1", "field2", "field3", "field4", "field5"],
      );
      assert.deepEqual(
        choices.filter((choice) => choice.disabled).map((choice) => choice.field.id),
        ["field6", "field7", "field8"],
      );
    });

    test("past the limit can't push a shown field off either", () => {
      const seventh = menuOf([]).find((choice) => choice.field.id === "field6");
      assert.equal(seventh?.disabled, true);
    });

    test("under the limit can all be ticked, and a shown one can always be unticked", () => {
      const hidden = many.map((field, index) => ({ field: field.id, hidden: index > 3 }));
      const choices = menuOf(hidden);
      assert.equal(choices.filter((choice) => choice.checked).length, 4);
      assert.equal(
        choices.some((choice) => choice.disabled),
        false,
      );
    });

    test("leave out what no card shows", () => {
      assert.deepEqual(
        cardFieldChoices(fields, [], "stage", "name").map((choice) => choice.field.id),
        ["amount", "owner"],
      );
    });
  });

  test("hide and show in the view's columns, which the table shares", () => {
    const hidden = withFieldHidden([{ field: "owner", hidden: false }], "amount", true);
    assert.deepEqual(hidden, [
      { field: "owner", hidden: false },
      { field: "amount", hidden: true },
    ]);
    assert.deepEqual(withFieldHidden(hidden, "amount", false)[1], {
      field: "amount",
      hidden: false,
    });
  });
});
