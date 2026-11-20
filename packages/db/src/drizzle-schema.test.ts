import assert from "node:assert/strict";
import { test } from "node:test";

import { is } from "drizzle-orm";
import { getTableConfig, PgTable } from "drizzle-orm/pg-core";

import * as appSchema from "./drizzle-schema";
import * as authSchema from "./drizzle-schema-auth";

const tables = Object.values({ ...appSchema, ...authSchema }).flatMap((value) =>
  is(value, PgTable) ? [getTableConfig(value)] : [],
);

test("every table has row-level security on", () => {
  assert.ok(tables.length > 20, `${tables.length} tables found`);
  assert.deepEqual(
    tables.filter((table) => !table.enableRLS).map((table) => table.name),
    [],
  );
});
