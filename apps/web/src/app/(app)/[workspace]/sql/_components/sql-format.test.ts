import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { formatSql } from "./sql-format.ts";

describe("formatting the console's SQL", () => {
  test("puts each clause on a line, keywords in capitals, and keeps strings as written", () => {
    assert.deepEqual(formatSql("select id, 'a;b' as note from deals where amount>10 order by 2"), {
      ok: true,
      sql: "SELECT\n  id,\n  'a;b' AS note\nFROM\n  deals\nWHERE\n  amount > 10\nORDER BY\n  2",
    });
  });

  test("separates statements by a blank line", () => {
    assert.deepEqual(formatSql("select 1;select 2"), {
      ok: true,
      sql: "SELECT\n  1;\n\nSELECT\n  2",
    });
  });

  test("says where SQL it can't read stops parsing", () => {
    const refused = formatSql("select ((( from");
    assert.equal(refused.ok, false);
    assert.match(refused.ok ? "" : refused.reason, /line 1 column 16/u);
  });
});
