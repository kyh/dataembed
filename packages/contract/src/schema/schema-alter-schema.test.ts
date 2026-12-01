import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { expressionProblem, schemaAlterInput } from "./schema-alter-schema.ts";

describe("expressionProblem", () => {
  test("takes one expression, semicolons and comment marks inside quotes included", () => {
    for (const expression of [
      "amount >= 0",
      "status IN ('a;b', 'c--d')",
      `lower("Name") <> ''`,
      "(a > 0) AND (b < 1)",
      "now()",
    ]) {
      assert.equal(expressionProblem(expression), null, expression);
    }
  });

  test("refuses what would end its clause or the statement", () => {
    assert.match(expressionProblem("a > 0); DROP TABLE t; --") ?? "", /semicolon/u);
    assert.match(expressionProblem("a > 0 -- rest") ?? "", /comment/u);
    assert.match(expressionProblem("a /* b */") ?? "", /comment/u);
    assert.match(expressionProblem("a > 0) OR (b") ?? "", /parentheses/u);
    assert.match(expressionProblem("(a > 0") ?? "", /parentheses/u);
    assert.match(expressionProblem("name = 'open") ?? "", /never closed/u);
  });
});

describe("schemaAlterInput", () => {
  test("fills each op's defaults and refuses a new name SQL would need quoted", () => {
    const parsed = schemaAlterInput.parse({
      object: "deals",
      ops: [{ columns: ["a"], op: "createIndex" }, { op: "dropTable" }],
    });

    assert.deepEqual(parsed.ops, [
      { columns: ["a"], method: "btree", op: "createIndex", unique: false },
      { cascade: false, op: "dropTable" },
    ]);
    assert.equal(
      schemaAlterInput.safeParse({ object: "deals", ops: [{ op: "renameTable", to: "Deals" }] })
        .success,
      false,
    );
    assert.equal(schemaAlterInput.safeParse({ object: "deals", ops: [] }).success, false);
  });
});
