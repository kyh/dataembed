import assert from "node:assert/strict";
import { test } from "node:test";

import { is } from "drizzle-orm";
import { getTableConfig, IndexedColumn, PgTable } from "drizzle-orm/pg-core";

import * as authSchema from "./drizzle-schema-auth.ts";
import * as appSchema from "./drizzle-schema.ts";

const MAX_IDENTIFIER_BYTES = 63;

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

test("a name written by hand is <table>_<purpose>_check, _index or _key; keys are named by drizzle-kit", () => {
  const strays = tables.flatMap((table) => {
    const named = (suffix: string, names: string[]) =>
      names.filter(
        (name) =>
          !name.startsWith(`${table.name}_`) ||
          !name.endsWith(`_${suffix}`) ||
          name.length <= table.name.length + suffix.length + 2,
      );

    return [
      ...named(
        "check",
        table.checks.map((check) => check.name),
      ),
      ...named(
        "index",
        table.indexes.flatMap((index) =>
          index.config.name !== undefined && index.config.name !== "" ? [index.config.name] : [],
        ),
      ),
      ...named("key", [
        ...table.uniqueConstraints.flatMap((unique) =>
          unique.isNameExplicit && unique.name !== undefined && unique.name !== ""
            ? [unique.name]
            : [],
        ),
        ...table.columns.flatMap((column) =>
          column.uniqueName !== undefined && column.uniqueName !== "" ? [column.uniqueName] : [],
        ),
      ]),
      ...table.foreignKeys.flatMap((key) => (key.isNameExplicit() ? [key.getName()] : [])),
      ...table.primaryKeys.flatMap((key) => (key.isNameExplicit ? [key.getName()] : [])),
    ];
  });

  assert.deepEqual(strays, []);
});

test("every index and unique name fits Postgres's 63 bytes, so a second push finds the names it made", () => {
  const names = tables.flatMap((table) => [
    ...table.checks.map((check) => check.name),
    ...table.indexes.map(
      (index) =>
        index.config.name ??
        `${table.name}_${index.config.columns.flatMap((column) => (is(column, IndexedColumn) ? [column.name] : [])).join("_")}_index`,
    ),
    ...table.uniqueConstraints.flatMap((unique) =>
      unique.name !== undefined && unique.name !== "" ? [unique.name] : [],
    ),
    ...table.columns.flatMap((column) =>
      column.isUnique ? [column.uniqueName ?? `${table.name}_${column.name}_key`] : [],
    ),
  ]);

  assert.ok(names.length > 80, `${names.length} names found`);
  assert.deepEqual(
    names.filter((name) => Buffer.byteLength(name) > MAX_IDENTIFIER_BYTES),
    [],
  );
});
