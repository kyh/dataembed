import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { dataembedRoleSql } from "./dataembed-role.ts";

describe("the SQL for a dataembed role", () => {
  test("grants rows and sequences in each schema for read and write, quoting names that need it", () => {
    const sql = dataembedRoleSql({
      accessMode: "read_write",
      database: "My App",
      schemas: ["public", 'Sales"Ops'],
    });

    assert.match(sql, /^GRANT CONNECT ON DATABASE "My App" TO dataembed;$/mu);
    assert.match(
      sql,
      /^GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO dataembed;$/mu,
    );
    assert.match(sql, /^GRANT USAGE ON SCHEMA "Sales""Ops" TO dataembed;$/mu);
    assert.match(sql, /^GRANT USAGE ON ALL SEQUENCES IN SCHEMA "Sales""Ops" TO dataembed;$/mu);
  });

  test("grants only SELECT for read-only, and never anything that creates", () => {
    const sql = dataembedRoleSql({ accessMode: "read_only", database: "app", schemas: [] });

    assert.match(sql, /^GRANT SELECT ON ALL TABLES IN SCHEMA public TO dataembed;$/mu);
    assert.doesNotMatch(sql, /INSERT|SEQUENCES|GRANT CREATE|GRANT ALL/u);
  });
});
