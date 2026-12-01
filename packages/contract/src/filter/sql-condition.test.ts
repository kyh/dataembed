import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { ProcedureContract } from "@orpc/contract";
import { z } from "zod";

import { getAccess } from "../access.ts";
import { ownInputOf } from "../agent-catalog.ts";
import { contract } from "../index.ts";
import { activeFilterGroup, filterGroupSchema } from "./filter-schema.ts";
import { sqlConditionProblem, sqlConditionSchema } from "./sql-condition.ts";

describe("a SQL condition", () => {
  test("takes one expression, its own values and balanced parentheses", () => {
    for (const sql of [
      "amount > 1000 AND closed_at IS NULL",
      "lower(title) LIKE 'a(%'",
      "note = 'it''s ) here'",
      '"weird ) name" IS NOT NULL',
      "E'\\')' = title",
      "amount > 1 -- a comment )",
      "amount > 1 /* a ) /* nested */ comment */",
    ]) {
      assert.equal(sqlConditionProblem(sql), null, sql);
    }
  });

  test("refuses ;, placeholders, dollar quotes, and what would close its parentheses", () => {
    const refused = {
      "$1 placeholder": "amount > $1",
      "? placeholder": "profile ? 'tier'",
      "a ( left open": "(amount > 1",
      "a ) that closes ours": "true) OR (true",
      "a comment left open": "amount > 1 /* open",
      "a quote left open": "title = 'open",
      "dollar quoting": "title = $$x$$",
      "semicolon in a string, as Tamery refuses it": "title = 'a;b'",
      "two statements": "true; DELETE FROM deals",
    };

    for (const [why, sql] of Object.entries(refused)) {
      assert.notEqual(sqlConditionProblem(sql), null, why);
      assert.equal(sqlConditionSchema.safeParse({ sql }).success, false, why);
    }
  });

  test("an empty one is a draft: not applied, and never matching every record", () => {
    const parsed = filterGroupSchema.parse({ conditions: [{ sql: "amount > 1" }] });
    assert.deepEqual(parsed.conditions, [{ sql: "amount > 1" }]);
    assert.equal(filterGroupSchema.safeParse({ conditions: [{ sql: "  " }] }).success, false);

    assert.deepEqual(activeFilterGroup({ conditions: [{ sql: " " }], join: "and" }).conditions, []);
  });
});

const SQL_DESCRIPTION = JSON.stringify(sqlConditionSchema.shape.sql.description);

const holdsSqlCondition = (input: z.ZodType) =>
  JSON.stringify(z.toJSONSchema(input, { io: "input", unrepresentable: "any" })).includes(
    SQL_DESCRIPTION,
  );

const STORES_A_READ = new Set(["views.create", "views.saveForEveryone", "views.update"]);

test("no write but a view's takes a SQL condition: it is a read's alone", () => {
  const takers: string[] = [];

  for (const [namespace, router] of Object.entries(contract)) {
    for (const [name, procedure] of Object.entries(router)) {
      assert.ok(procedure instanceof ProcedureContract);
      const path = `${namespace}.${name}`;
      const input = ownInputOf(procedure);

      if (getAccess(procedure)?.kind !== "write") {
        continue;
      }

      if (holdsSqlCondition(input)) {
        takers.push(path);
      }
    }
  }

  assert.deepEqual(takers.toSorted(), [...STORES_A_READ].toSorted());
});
