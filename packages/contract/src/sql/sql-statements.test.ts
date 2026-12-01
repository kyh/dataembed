import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { statementAt, statementsOf } from "./sql-statements.ts";

const SCRIPT = "select 1;\n\n-- the deals\nselect ';', $$a;b$$ from deals;\n\n  select 3\n";

const at = (caret: number) => statementAt(SCRIPT, { from: caret, to: caret })?.sql;

describe("the console's statements", () => {
  test("splits on semicolons outside strings, leaving comments and blank lines out", () => {
    assert.deepEqual(statementsOf(SCRIPT), [
      { from: 0, sql: "select 1;" },
      { from: 24, sql: "select ';', $$a;b$$ from deals;" },
      { from: 59, sql: "select 3" },
    ]);
    assert.deepEqual(statementsOf("  \n-- nothing\n"), []);
  });

  test("the caret runs the statement it's in, or the last one before it", () => {
    assert.equal(at(3), "select 1;");
    assert.equal(at(9), "select 1;");
    assert.equal(at(14), "select 1;");
    assert.equal(at(30), "select ';', $$a;b$$ from deals;");
    assert.equal(at(SCRIPT.length), "select 3");
    assert.equal(statementAt("\n\nselect 1", { from: 0, to: 0 })?.sql, "select 1");
    assert.equal(statementAt("  ", { from: 1, to: 1 }), null);
  });

  test("a selection runs as it is, whichever way it was made", () => {
    assert.deepEqual(statementAt(SCRIPT, { from: 34, to: 24 }), { from: 24, sql: "select ';'" });
    assert.deepEqual(statementAt(SCRIPT, { from: 9, to: 11 }), null);
  });
});
