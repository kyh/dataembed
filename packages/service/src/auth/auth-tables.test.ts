import assert from "node:assert/strict";
import { after, describe, test } from "node:test";

import { db } from "@repo/db/drizzle-client";
import * as drizzleSchema from "@repo/db/drizzle-schema-auth";
import { getAuthTables } from "better-auth/db";
import { getColumns, is, Table } from "drizzle-orm";

import { apiKeyAuth } from "./api-keys";
import { getAuth } from "./auth";
import { eveTokenAuth } from "./eve-tokens";

// better-auth checks its tables against the schema only at startup; this runs that check in the
// gate, which has no database, and adds what it skips (unknown columns, NOT NULL parity), for each
// instance. The others share people's tables without the plugins that add to them, so each checks
// only its own. Both sides match on export key and property name, as the drizzle adapter resolves
// them. Making people's instance seeds the OAuth resource, so the pool is closed afterwards.

const instances = { apiKeys: apiKeyAuth(), eveTokens: eveTokenAuth(), people: getAuth() };
const peopleTables = getAuthTables(getAuth().options);

after(async () => {
  await db.$client.end({ timeout: 2 });
});

const drizzleTables = new Map<string, Table>(
  Object.entries(drizzleSchema).flatMap(([key, value]) =>
    is(value, Table) ? [[key, value] as const] : [],
  ),
);

const fieldNamesOf = (authTable: ReturnType<typeof getAuthTables>[string]) =>
  Object.entries(authTable.fields).map(([key, field]) => field.fieldName ?? key);

const checkTables = (authTables: ReturnType<typeof getAuthTables>) => {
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
};

for (const [name, instance] of Object.entries(instances)) {
  describe(name, () => {
    test("the Drizzle schema has every table and column better-auth writes", async () => {
      const { explicitSchemaCheck } = await instance.$context;
      assert.ok(explicitSchemaCheck, "the Drizzle adapter registers a schema check");
      await explicitSchemaCheck();
    });

    const tables = getAuthTables(instance.options);
    checkTables(
      name === "people"
        ? tables
        : Object.fromEntries(Object.entries(tables).filter(([key]) => !(key in peopleTables))),
    );
  });
}
