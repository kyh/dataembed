import type {
  ConnectionErrorKind,
  ConnectionWarning,
  TestConnectionResult,
} from "@repo/contract/data-source/data-source-schema";
import { canWriteRows } from "@repo/contract/data-source/data-source-schema";

import { CONNECTION_ERROR_MESSAGES } from "./errors";
import type { ConnectionCode, DataSourceErrorCode } from "./errors";
import type {
  AggregateQuery,
  CountQuery,
  KeyCheck,
  ListQuery,
  ObjectBinding,
  SourceReader,
} from "./source";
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
import { toDataSourceError } from "./driver-error";
import { introspectSchemas } from "./introspect";
import type { Operations } from "./operation";
import { firstNumber, firstRow, matchIn } from "./operation";
import type { SqlQuery } from "./sql";
import { arrayLiteral } from "./sql";

/**
 * What a test calls a failure that isn't the connection's own. Every code is here, so a new one
 * says which it is.
 */
const TEST_FAILURE_KINDS: Record<
  Exclude<DataSourceErrorCode, ConnectionCode>,
  ConnectionErrorKind
> = {
  busy: "unknown",
  conflict: "unknown",
  constraint: "unknown",
  not_found: "unknown",
  permission: "permission",
  query: "unknown",
  read_only: "unknown",
  schema_mismatch: "unknown",
  stale: "unknown",
  timeout: "timeout",
  unique_violation: "unknown",
  validation: "unknown",
};

/**
 * A failed connection says how itself. Of the rest, a missing privilege and a timeout keep their
 * own words; a failure the test has no kind for is worded as unknown.
 */
const failedTest = (cause: unknown): TestConnectionResult => {
  const error = toDataSourceError(cause);
  if ("connectionKind" in error.failure) {
    return { kind: error.failure.connectionKind, message: error.message, ok: false };
  }
  const kind = TEST_FAILURE_KINDS[error.failure.code];
  return {
    kind,
    message: kind === "unknown" ? CONNECTION_ERROR_MESSAGES.unknown : error.message,
    ok: false,
  };
};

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

const TEST_QUERY: SqlQuery = {
  params: [],
  text: `SELECT current_setting('server_version_num') AS "version",
  pg_is_in_recovery()::text AS "in_recovery",
  coalesce((SELECT (rolsuper OR rolbypassrls)::text FROM pg_catalog.pg_roles WHERE rolname = current_user), 'false') AS "overprivileged"`,
};

const OVERPRIVILEGED: ConnectionWarning = {
  code: "overprivileged",
  message:
    "This user is a superuser or bypasses row-level security. Create a dedicated role with access to just the tables you want in dataembed.",
};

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

// Only a replica refuses a write. `default_transaction_read_only` is no more than a default, and
// every write begins READ WRITE (`transaction.ts`).
const REPLICA: ConnectionWarning = {
  code: "read_only_server",
  message:
    "This server is a replica, which only allows reads, so record writes will fail: connect to the primary, or choose read-only.",
};

/**
 * Every read, `test` included, runs READ ONLY (`Operations.read`), whatever the source's mode: a
 * replica refuses a transaction that begins any other way.
 */
export const createPostgresReader = (operations: Operations): SourceReader => {
  const { options, read, target } = operations;

  const count: SourceReader["count"] = async (query: CountQuery, { cap, timeoutMs }) => {
    const capped = compileCappedCount(query, cap);
    const unfiltered = (query.filter?.conditions.length ?? 0) === 0 && !query.search?.text.trim();
    return await read(
      async (scope) => {
        if (unfiltered) {
          const estimate = await firstNumber(scope, compileRowEstimate(query.object), "n", -1);
          // Small or never-analyzed tables are cheap to count exactly (at most cap + 1 rows).
          if (estimate > cap) {
            return { count: Math.round(estimate), kind: "estimate" };
          }
        }
        const counted = await firstNumber(scope, capped, "n", 0);
        return counted > cap ? { count: cap, kind: "at_least" } : { count: counted, kind: "exact" };
      },
      Math.min(timeoutMs, options.statementTimeoutMs),
    );
  };

  const aggregate = async (query: AggregateQuery) => {
    const compiled = compileAggregate(query);
    const rows = await read((scope) => scope.query(compiled));
    return readAggregate(compiled, rows);
  };

  const checkKey = async (object: ObjectBinding, columns: string[]): Promise<KeyCheck> => {
    const compiled = compileKeyCheck(object, columns);
    const row = await read((scope) => firstRow(scope, compiled));
    return { duplicates: Number(row?.duplicates ?? 0), nulls: Number(row?.nulls ?? 0) };
  };

  // A failure is the test's result, not an error; any failure forgets the pool (one pinned to an
  // address the host moved from fails every test until it is replaced).
  const test: SourceReader["test"] = async (schemas) => {
    try {
      const checksSchema = options.accessMode === "schema_write" && schemas !== undefined;
      const [facts, privilege] = await read(async (scope) => [
        await firstRow(scope, TEST_QUERY),
        checksSchema ? await firstRow(scope, schemaPrivilegeQuery(schemas)) : undefined,
      ]);
      const warnings = [
        ...(facts?.overprivileged === "true" ? [OVERPRIVILEGED] : []),
        ...(facts?.in_recovery === "true" && canWriteRows(options.accessMode) ? [REPLICA] : []),
        ...(privilege?.can_create === "false" ? [NO_SCHEMA_PRIVILEGE] : []),
      ];
      const version = versionOf(facts?.version ?? "");
      return {
        ok: true,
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
      const rows = await read((scope) => scope.query(compiled));
      return rows.map((row) => readRow(compiled.plan, row));
    },
    introspect: (schemas) => read((scope) => introspectSchemas(scope, schemas)),
    list: async (query: ListQuery) => {
      const compiled = compileList(query);
      const rows = await read((scope) => scope.query(compiled));
      return {
        nextCursor: nextCursorOf(compiled, rows),
        rows: rows.slice(0, compiled.limit).map((row) => readRow(compiled.plan, row)),
      };
    },
    matchIds: async (object, recordIds, select) => {
      if (recordIds.length === 0) {
        return [];
      }
      return await read((scope) => matchIn(scope, object, recordIds, select));
    },
    matchValues: async (object, column, values, select) => {
      if (values.length === 0) {
        return [];
      }
      const compiled = compileMatchValues(object, column, values, select);
      const rows = await read((scope) => scope.query(compiled));
      return rows.map((row) => ({
        at: Number(row[MATCHED_AT_ALIAS]),
        row: readRow(compiled.plan, row),
      }));
    },
    test,
  };
};
