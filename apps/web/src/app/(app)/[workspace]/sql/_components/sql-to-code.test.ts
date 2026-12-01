import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { codeOf, parameterized, simpleSelectOf } from "./sql-to-code.ts";

const SIMPLE =
  "SELECT id, name FROM deals WHERE amount > 50 AND stage = 'won' ORDER BY name DESC LIMIT 10;";

describe("query to code", () => {
  test("only literals a parameter can stand for become values", () => {
    const pieces = parameterized(
      "select * from deals where name = 'O''Neil' and closed > date '2026-01-01' and n like '%x' limit 5",
    );

    assert.deepEqual(
      pieces.map(({ value }) => value),
      ["O'Neil", "%x", 5, null],
    );
    assert.match(pieces.map(({ text }) => text).join("?"), /date '2026-01-01'/u);
  });

  test("node-postgres gets numbered parameters and their values", () => {
    assert.equal(
      codeOf(SIMPLE, "pg").code,
      [
        "const { rows } = await client.query(",
        "  `",
        "  SELECT id, name FROM deals WHERE amount > $1 AND stage = $2 ORDER BY name DESC LIMIT $3",
        "  `,",
        '  [50, "won", 10],',
        ");",
      ].join("\n"),
    );
  });

  test("Drizzle's sql template binds the same values, escaping what a template would read", () => {
    const { code } = codeOf(["select '`$", "{x}`' as a from t where id = 1"].join(""), "drizzle");
    assert.match(code, /^import \{ sql \} from "drizzle-orm";/u);
    assert.match(code, /select '\\`\\\$\{x\}\\`' as a from t where id = \$\{1\}/u);
  });

  test("Kysely builds a simple SELECT and takes anything else as its sql template", () => {
    const built = codeOf(SIMPLE, "kysely");
    assert.equal(built.builder, true);
    assert.equal(
      built.code,
      [
        "const rows = await db",
        '  .selectFrom("deals")',
        '  .select(["id", "name"])',
        '  .where("amount", ">", 50)',
        '  .where("stage", "=", "won")',
        '  .orderBy("name", "desc")',
        "  .limit(10)",
        "  .execute();",
      ].join("\n"),
    );

    assert.ok(simpleSelectOf("select * from sales.deals")?.columns === null);

    for (const sql of [
      "select count(*) from deals",
      "select id from deals d join people p on p.id = d.person",
      "select id from deals where a = 1 or b = 2",
      "update deals set a = 1",
    ]) {
      assert.equal(simpleSelectOf(sql), null, sql);
      assert.equal(codeOf(sql, "kysely").builder, false, sql);
    }
  });
});
