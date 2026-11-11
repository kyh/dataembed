import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { createMoveFocus } from "./move-focus";

const menu = () => {
  const focused: string[] = [];
  return {
    focus: () => {
      focused.push("focused");
    },
    focused,
  };
};

describe("focus after Move to", () => {
  test("goes to the moved card's menu in its new column, once", () => {
    const moveFocus = createMoveFocus();
    const landed = menu();
    moveFocus.follow("acme", "option:won");
    moveFocus.moved("acme", true);
    moveFocus.cardMounted("acme", landed);
    moveFocus.cardMounted("acme", landed);
    assert.equal(landed.focused.length, 1);
  });

  test("stays put for every other card that mounts meanwhile", () => {
    const moveFocus = createMoveFocus();
    const other = menu();
    moveFocus.follow("acme", "option:won");
    moveFocus.cardMounted("globex", other);
    assert.equal(other.focused.length, 0);
  });

  test("goes to the column's menu when the column doesn't show the card", () => {
    const moveFocus = createMoveFocus();
    const column = menu();
    const later = menu();
    moveFocus.columnMenu("option:won")(column);
    moveFocus.follow("acme", "option:won");
    moveFocus.moved("acme", false);
    assert.equal(column.focused.length, 1);

    moveFocus.cardMounted("acme", later);
    assert.equal(later.focused.length, 0, "Load more bringing the card takes no focus");
  });

  test("leaves a drag to dnd-kit, which gives focus back to the card itself", () => {
    const moveFocus = createMoveFocus();
    const column = menu();
    const landed = menu();
    moveFocus.columnMenu("option:won")(column);
    moveFocus.moved("acme", false);
    moveFocus.cardMounted("acme", landed);
    assert.equal(column.focused.length, 0);
    assert.equal(landed.focused.length, 0);
  });

  test("a column's menu has one ref for the board's life, so a render doesn't attach it again", () => {
    const moveFocus = createMoveFocus();
    assert.equal(moveFocus.columnMenu("option:won"), moveFocus.columnMenu("option:won"));
    assert.notEqual(moveFocus.columnMenu("option:won"), moveFocus.columnMenu("option:lost"));
  });

  test("a column that left the board can't take it", () => {
    const moveFocus = createMoveFocus();
    const column = menu();
    const release = moveFocus.columnMenu("option:won")(column);
    release();
    moveFocus.follow("acme", "option:won");
    moveFocus.moved("acme", false);
    assert.equal(column.focused.length, 0);
  });
});
