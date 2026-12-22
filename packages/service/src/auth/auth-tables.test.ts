import assert from "node:assert/strict";
import { after, describe, test } from "node:test";

import { baseColumns } from "@repo/db/base-columns";
import { db } from "@repo/db/drizzle-client";
import * as drizzleSchema from "@repo/db/drizzle-schema-auth";
import { getAuthTables } from "better-auth/db";
import { getColumns, is, Table } from "drizzle-orm";

import { apiKeyAuth } from "./api-key-plugin.ts";
import { getAuth } from "./auth.ts";

const instances = { apiKeys: apiKeyAuth(), people: getAuth() };
const peopleTables = getAuthTables(getAuth().options);

after(async () => {
  await db.$client.end({ timeout: 2 });
});

const drizzleTables = new Map<string, Table>(
  Object.entries(drizzleSchema).flatMap(([key, value]) =>
    is(value, Table) ? [[key, value] as const] : [],
  ),
);

type AuthTable = ReturnType<typeof getAuthTables>[string];

const pairOf = (authTable: AuthTable | undefined) => {
  const table = drizzleTables.get(`${authTable?.modelName}s`);
  assert.ok(authTable && table, `no Drizzle export ${authTable?.modelName}s`);

  return { authTable, table };
};

const fieldNamesOf = (authTable: AuthTable) =>
  Object.entries(authTable.fields).map(([key, field]) => field.fieldName ?? key);

const baseColumnNames = new Set(Object.keys(baseColumns));

const checkTables = (authTables: ReturnType<typeof getAuthTables>) => {
  for (const key of Object.keys(authTables)) {
    describe(key, () => {
      test("declares only the fields better-auth knows about, and the base columns", () => {
        const { authTable, table } = pairOf(authTables[key]);
        const known = new Set([...fieldNamesOf(authTable), ...baseColumnNames]);
        const extra = Object.keys(getColumns(table)).filter((property) => !known.has(property));
        assert.deepEqual(extra, []);
      });

      test("has a uuid id that Postgres mints, since better-auth leaves it to the default", () => {
        const { id } = getColumns(pairOf(authTables[key]).table);
        assert.equal(id?.getSQLType(), "uuid");
        assert.ok(id?.hasDefault);
      });

      test("matches better-auth on which fields are NOT NULL, a base column always being so", () => {
        const { authTable, table } = pairOf(authTables[key]);
        const columns = getColumns(table);

        const mismatched = Object.entries(authTable.fields)
          .map(([fieldKey, field]) => {
            const fieldName = field.fieldName ?? fieldKey;

            return {
              fieldName,
              notNull: field.required === true || baseColumnNames.has(fieldName),
            };
          })
          .filter(({ fieldName, notNull }) => {
            const column = columns[fieldName];

            return column !== undefined && column.notNull !== notNull;
          })
          .map(({ fieldName, notNull }) => `${fieldName}: expected notNull=${notNull}`);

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

test("the tokens a sign-in provider issues are stored encrypted", () => {
  assert.equal(getAuth().options.account.encryptOAuthTokens, true);
});
