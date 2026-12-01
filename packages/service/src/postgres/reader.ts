import type {
  ConnectionErrorKind,
  ConnectionWarning,
  TestConnectionResult,
} from "@repo/contract/data-source/data-source-schema";
import { canWriteRows } from "@repo/contract/data-source/data-source-schema";
import postgres from "postgres";

import { compileAggregate, readAggregate } from "./compile-aggregate.ts";
import {
  compileCappedCount,
  compileGetMany,
  compileKeyCheck,
  compileList,
  compileMatchValues,
  compileUnfilteredCount,
  MATCHED_AT_ALIAS,
  nextCursorOf,
  readRow,
} from "./compile.ts";
import { causesOf, toDataSourceError } from "./driver-error.ts";
import { CONNECTION_ERROR_MESSAGES } from "./errors.ts";
import type { ConnectionCode, DataSourceErrorCode } from "./errors.ts";
import { introspectSchemas } from "./introspect.ts";
import type { Operations } from "./operation.ts";
import { firstNumber, firstRow, matchIn } from "./operation.ts";
import type {
  AggregateQuery,
  CountQuery,
  ListQuery,
  ObjectBinding,
  SourceReader,
} from "./source.ts";
import { withSqlConditions } from "./sql-conditions.ts";
import type { SqlQuery } from "./sql.ts";
import { arrayLiteral } from "./sql.ts";
import { readTableStructure } from "./structure.ts";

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

const UNDEFINED_OBJECT = "42704";

const isBeforePostgres12 = (cause: unknown) =>
  causesOf(cause).some(
    (error) => error instanceof postgres.PostgresError && error.code === UNDEFINED_OBJECT,
  );

const failedTest = (cause: unknown) => {
  if (isBeforePostgres12(cause)) {
    return {
      kind: "unknown",
      message: "Dataembed needs PostgreSQL 12 or later.",
      ok: false,
    } satisfies TestConnectionResult;
  }

  const error = toDataSourceError(cause);

  if ("connectionKind" in error.failure) {
    return {
      kind: error.failure.connectionKind,
      message: error.message,
      ok: false,
    } satisfies TestConnectionResult;
  }

  const kind = TEST_FAILURE_KINDS[error.failure.code];

  return {
    kind,
    message: kind === "unknown" ? CONNECTION_ERROR_MESSAGES.unknown : error.message,
    ok: false,
  } satisfies TestConnectionResult;
};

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

const schemaPrivilegeQuery = (schemas: readonly string[]) =>
  ({
    params: [arrayLiteral(schemas)],
    text: `SELECT coalesce(bool_and(has_schema_privilege(nspname, 'CREATE')), false)::text AS "can_create"
FROM pg_catalog.pg_namespace WHERE nspname = ANY($1::text::text[])`,
  }) satisfies SqlQuery;

const NO_SCHEMA_PRIVILEGE: ConnectionWarning = {
  code: "no_schema_privilege",
  message:
    "Schema changes are allowed, but this user can't create in these schemas: grant it CREATE on them, or choose read & write.",
};

const REPLICA: ConnectionWarning = {
  code: "read_only_server",
  message:
    "This server is a replica, which only allows reads, so record writes will fail: connect to the primary, or choose read-only.",
};

/**
 * Every read, `test` included, runs READ ONLY (`Operations.read`), whatever the source's mode: a
 * replica refuses a transaction that begins any other way.
 */
export const createPostgresReader = (operations: Operations) => {
  const { options, read, target } = operations;

  const count: SourceReader["count"] = async (query: CountQuery, { cap, timeoutMs }) => {
    const capped = compileCappedCount(query, cap);

    const unfiltered =
      (query.filter?.conditions.length ?? 0) === 0 && (query.search?.text.trim() ?? "") === "";

    return await read(
      async (tx) => {
        if (unfiltered) {
          const row = await firstRow(tx, compileUnfilteredCount(query.object, cap));
          const estimate = Number(row?.estimate ?? -1);

          if (estimate > cap) {
            return { count: Math.round(estimate), kind: "estimate" };
          }

          const counted = Number(row?.n ?? 0);

          return counted > cap
            ? { count: cap, kind: "at_least" }
            : { count: counted, kind: "exact" };
        }

        const counted = await withSqlConditions(
          tx,
          query,
          async () => await firstNumber(tx, capped, "n", 0),
        );

        return counted > cap ? { count: cap, kind: "at_least" } : { count: counted, kind: "exact" };
      },
      Math.min(timeoutMs, options.statementTimeoutMs),
    );
  };

  const aggregate = async (query: AggregateQuery) => {
    const compiled = compileAggregate(query);

    const rows = await read(
      async (tx) => await withSqlConditions(tx, query, async () => await tx.query(compiled)),
    );

    return readAggregate(compiled, rows);
  };

  const checkKey = async (object: ObjectBinding, columns: string[]) => {
    const compiled = compileKeyCheck(object, columns);
    const row = await read(async (tx) => await firstRow(tx, compiled));

    return { duplicates: Number(row?.duplicates ?? 0), nulls: Number(row?.nulls ?? 0) };
  };

  const test: SourceReader["test"] = async (schemas) => {
    try {
      const checksSchema = options.accessMode === "schema_write" && schemas !== undefined;

      const [facts, privilege] = await read(async (tx) => [
        await firstRow(tx, TEST_QUERY),
        checksSchema ? await firstRow(tx, schemaPrivilegeQuery(schemas)) : undefined,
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
      target.forget?.();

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
      const rows = await read(async (tx) => await tx.query(compiled));

      return rows.map((row) => readRow(compiled.plan, row));
    },
    introspect: async (schemas) => await read(async (tx) => await introspectSchemas(tx, schemas)),
    list: async (query: ListQuery) => {
      const compiled = compileList(query);

      const rows = await read(
        async (tx) => await withSqlConditions(tx, query, async () => await tx.query(compiled)),
      );

      return {
        nextCursor: nextCursorOf(compiled, rows),
        offset: compiled.position?.kind === "offset" ? compiled.position.offset : 0,
        rows: rows.slice(0, compiled.limit).map((row) => readRow(compiled.plan, row)),
      };
    },
    matchIds: async (object, recordIds, select) => {
      if (recordIds.length === 0) {
        return [];
      }

      return await read(async (tx) => await matchIn(tx, object, recordIds, select));
    },
    matchValues: async (object, column, values, select) => {
      if (values.length === 0) {
        return [];
      }

      const compiled = compileMatchValues(object, column, values, select);
      const rows = await read(async (tx) => await tx.query(compiled));

      return rows.map((row) => ({
        at: Number(row[MATCHED_AT_ALIAS]),
        row: readRow(compiled.plan, row),
      }));
    },
    structure: async (schema, table) =>
      await read(async (tx) => await readTableStructure(tx, schema, table)),
    test,
  } satisfies SourceReader;
};
