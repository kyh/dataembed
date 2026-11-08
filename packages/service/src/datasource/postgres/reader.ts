/**
 * The Postgres `SourceReader` of a connected database (the sample is one too). Every call is one
 * transaction (`transaction.ts`) running statements from `compile.ts`; rows come back as text
 * and are normalized by `normalize.ts`.
 */
import type {
  ConnectionWarning,
  TestConnectionResult,
} from "@repo/contract/data-source/data-source-schema";

import type {
  AggregateQuery,
  CountQuery,
  KeyCheck,
  ListQuery,
  ObjectBinding,
  SourceReader,
} from "../source";
import {
  compileCappedCount,
  compileGetMany,
  compileKeyCheck,
  compileList,
  compileMatchValues,
  compileRowEstimate,
  MATCHED_AT_ALIAS,
  nextCursorOf,
  readRow,
} from "./compile";
import { compileAggregate, readAggregate } from "./compile-aggregate";
import { classifyConnectionError } from "./connect";
import { introspectSchemas } from "./introspect";
import type { Operations } from "./operation";
import { firstNumber, firstRow, matchIn } from "./operation";
import type { SqlQuery } from "./sql";
import { arrayLiteral } from "./sql";

const failedTest = (cause: unknown): TestConnectionResult => ({
  ok: false,
  ...classifyConnectionError(cause instanceof Error ? cause : new Error(String(cause))),
});

/** `160004` → `16.4`; `90624` → `9.6.24` (before 10, the second number was part of the major). */
const versionOf = (serverVersionNum: string) => {
  const number = Number(serverVersionNum);
  if (!Number.isInteger(number) || number <= 0) {
    return null;
  }
  const major = Math.floor(number / 10_000);
  return major >= 10
    ? `${major}.${number % 10_000}`
    : `${major}.${Math.floor(number / 100) % 100}.${number % 100}`;
};

/**
 * What a connection test reads: the server's version, whether it only allows reads, and whether
 * the role is overprivileged.
 */
const TEST_QUERY: SqlQuery = {
  params: [],
  text: `SELECT current_setting('server_version_num') AS "version",
  (pg_is_in_recovery() OR current_setting('default_transaction_read_only') = 'on')::text AS "read_only",
  coalesce((SELECT (rolsuper OR rolbypassrls)::text FROM pg_catalog.pg_roles WHERE rolname = current_user), 'false') AS "overprivileged"`,
};

const OVERPRIVILEGED: ConnectionWarning = {
  code: "overprivileged",
  message:
    "This user is a superuser or bypasses row-level security. Create a dedicated role with access to just the tables you want in dataembed.",
};

/** Whether the role may create in every one of `schemas` that exists (none existing: no). */
const schemaPrivilegeQuery = (schemas: readonly string[]): SqlQuery => ({
  params: [arrayLiteral(schemas)],
  text: `SELECT coalesce(bool_and(has_schema_privilege(nspname, 'CREATE')), false)::text AS "can_create"
FROM pg_catalog.pg_namespace WHERE nspname = ANY($1::text::text[])`,
});

const NO_SCHEMA_PRIVILEGE: ConnectionWarning = {
  code: "no_schema_privilege",
  message:
    "Schema changes are allowed, but this user can't create in these schemas: grant it CREATE on them, or choose read & write.",
};

/** A query in its own time zone, or in UTC when it names none. */
const withTimeZone = <T extends { timeZone: string }>(query: T): T =>
  query.timeZone ? query : { ...query, timeZone: "UTC" };

export const createPostgresReader = (operations: Operations): SourceReader => {
  const { options, run, target } = operations;

  const count: SourceReader["count"] = async (query: CountQuery, { cap, timeoutMs }) => {
    const capped = compileCappedCount(withTimeZone(query), cap);
    const unfiltered = (query.filter?.conditions.length ?? 0) === 0 && !query.search?.text.trim();
    return await run(
      {},
      async (scope) => {
        if (unfiltered) {
          const estimate = await firstNumber(scope, compileRowEstimate(query.object), "n", -1);
          // Small or never-analyzed tables are cheap to count exactly (at most cap + 1 rows).
          if (estimate > cap) {
            return { count: Math.round(estimate), exact: false };
          }
        }
        const counted = await firstNumber(scope, capped, "n", 0);
        return counted > cap ? { count: cap, exact: false } : { count: counted, exact: true };
      },
      {
        accessMode: options.accessMode,
        statementTimeoutMs: Math.min(timeoutMs, options.statementTimeoutMs),
      },
    );
  };

  const aggregate = async (query: AggregateQuery) => {
    const compiled = compileAggregate(withTimeZone(query));
    const rows = await run({}, (scope) => scope.query(compiled), {
      accessMode: "read_only",
      statementTimeoutMs: options.statementTimeoutMs,
    });
    return readAggregate(compiled, rows);
  };

  const checkKey = async (object: ObjectBinding, columns: string[]): Promise<KeyCheck> => {
    const compiled = compileKeyCheck(object, columns);
    const row = await run({}, (scope) => firstRow(scope, compiled), {
      accessMode: "read_only",
      statementTimeoutMs: options.statementTimeoutMs,
    });
    return { duplicates: Number(row?.duplicates ?? 0), nulls: Number(row?.nulls ?? 0) };
  };

  // A failure is the test's result, not an error; any failure forgets the pool (one pinned to an
  // address the host moved from fails every test until it is replaced).
  const test: SourceReader["test"] = async (schemas) => {
    try {
      const checksSchema = options.accessMode === "schema_write" && schemas !== undefined;
      const [facts, privilege] = await run({}, async (scope) => [
        await firstRow(scope, TEST_QUERY),
        checksSchema ? await firstRow(scope, schemaPrivilegeQuery(schemas)) : undefined,
      ]);
      const warnings = [
        ...(facts?.overprivileged === "true" ? [OVERPRIVILEGED] : []),
        ...(privilege?.can_create === "false" ? [NO_SCHEMA_PRIVILEGE] : []),
      ];
      const version = versionOf(facts?.version ?? "");
      return {
        ok: true,
        readOnly: facts?.read_only === "true",
        server: version === null ? "PostgreSQL" : `PostgreSQL ${version}`,
        warnings,
      };
    } catch (error) {
      target.forget();
      return failedTest(error);
    }
  };

  return {
    aggregate,
    checkKey,
    count,
    getMany: async (object, recordIds, select) => {
      if (recordIds.length === 0) {
        return [];
      }
      const compiled = compileGetMany(object, recordIds, select);
      const rows = await run({}, (scope) => scope.query(compiled));
      return rows.map((row) => readRow(compiled.plan, row));
    },
    introspect: (schemas) => run({}, (scope) => introspectSchemas(scope, schemas)),
    list: async (query: ListQuery) => {
      const compiled = compileList(withTimeZone(query));
      const rows = await run({}, (scope) => scope.query(compiled));
      return {
        nextCursor: nextCursorOf(compiled, rows),
        rows: rows.slice(0, compiled.limit).map((row) => readRow(compiled.plan, row)),
      };
    },
    matchIds: async (object, recordIds, select) => {
      if (recordIds.length === 0) {
        return [];
      }
      return await run({}, (scope) => matchIn(scope, object, recordIds, select));
    },
    matchValues: async (object, column, values, select) => {
      if (values.length === 0) {
        return [];
      }
      const compiled = compileMatchValues(object, column, values, select);
      const rows = await run({}, (scope) => scope.query(compiled));
      return rows.map((row) => ({
        at: Number(row[MATCHED_AT_ALIAS]),
        row: readRow(compiled.plan, row),
      }));
    },
    test,
  };
};
