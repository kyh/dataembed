// Every table has row-level security on and no policy, so a role that isn't the app's own (a
// hosted Supabase's PostgREST roles) reads and writes nothing. A table made with a plain `pgTable`
// would be open to them, and nothing else would say so.
import assert from "node:assert/strict";
import { test } from "node:test";

import * as appSchema from "@repo/db/drizzle-schema";
import * as authSchema from "@repo/db/drizzle-schema-auth";
import { is } from "drizzle-orm";
import { getTableConfig, PgTable } from "drizzle-orm/pg-core";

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
