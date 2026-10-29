import assert from "node:assert/strict";
import { after, describe, test } from "node:test";

import { db } from "@repo/db/drizzle-client";
import * as drizzleSchema from "@repo/db/drizzle-schema-auth";
import { getAuthTables } from "better-auth/db";
import { getColumns, is, Table } from "drizzle-orm";

import { getAuth } from "./auth";

/**
 * better-auth owns the shape of its tables; the Drizzle schema is a hand-written mirror of them.
 * better-auth's own check (`explicitSchemaCheck`, which the Drizzle adapter registers) reads the
 * schema without a connection and reports a table or column it writes that the schema lacks, and
 * a NOT NULL column it never writes; it runs when the instance starts and before each auth
 * request. This file runs it in the gate, which has no database, and adds what it doesn't
 * check: no column better-auth doesn't know about, and the same NOT NULL on every field.
 *
 * The drizzle adapter resolves `relations[modelName].table` and then `table[fieldName]`, so both
 * sides are matched on the *export key* and the *property name* — not on the physical
 * table/column names, which may differ (`accountId` -> "account_id").
 *
 * Importing `auth` pulls in the Drizzle client, which throws when POSTGRES_URL is unset — hence
 * the placeholder DSN on the `test` script. Nothing here queries, but making the instance
 * (`getAuth`) starts better-auth, which seeds the OAuth provider's resource (logged and skipped
 * when the placeholder is never reachable), so the pool is closed afterwards.
 */

const authTables = getAuthTables(getAuth().options);

after(async () => {
  await db.$client.end({ timeout: 2 });
});

test("the Drizzle schema has every table and column better-auth writes", async () => {
  const { explicitSchemaCheck } = await getAuth().$context;
  assert.ok(explicitSchemaCheck, "the Drizzle adapter registers a schema check");
  await explicitSchemaCheck();
});

const drizzleTables = new Map<string, Table>(
  Object.entries(drizzleSchema).flatMap(([key, value]) =>
    is(value, Table) ? [[key, value] as const] : [],
  ),
);

const fieldNamesOf = (authTable: (typeof authTables)[string]) =>
  Object.entries(authTable.fields).map(([key, field]) => field.fieldName ?? key);

for (const key of Object.keys(authTables)) {
  describe(key, () => {
    const authTable = authTables[key];

    test("does not declare fields better-auth does not know about", () => {
      const table = drizzleTables.get(authTable?.modelName ?? "");
      if (!authTable || !table) {
        return;
      }
      const known = new Set([...fieldNamesOf(authTable), "id"]);
      const extra = Object.keys(getColumns(table)).filter((property) => !known.has(property));
      assert.deepEqual(extra, []);
    });

    test("matches better-auth on which fields are NOT NULL", () => {
      const table = drizzleTables.get(authTable?.modelName ?? "");
      if (!authTable || !table) {
        return;
      }
      const columns = getColumns(table);
      const mismatched = Object.entries(authTable.fields)
        .map(([fieldKey, field]) => ({
          fieldName: field.fieldName ?? fieldKey,
          required: field.required === true,
        }))
        .filter(({ fieldName, required }) => {
          const column = columns[fieldName];
          return column !== undefined && column.notNull !== required;
        })
        .map(({ fieldName, required }) => `${fieldName}: expected notNull=${required}`);
      assert.deepEqual(mismatched, []);
    });
  });
}
