/**
 * The Postgres `SourceReader`, for connected databases and the workspace database alike. Every
 * call is one transaction (`transaction.ts`) running statements from `compile.ts`; rows come back
 * as text and are normalized by `normalize.ts`.
 */
import type {
  ConnectionWarning,
  TestConnectionResult,
} from "@repo/contract/data-source/data-source-schema";

import type { CountQuery, KeyCheck, ListQuery, ObjectBinding, SourceReader } from "../source";
import {
  compileCappedCount,
  compileGetMany,
  compileKeyCheck,
  compileList,
  compileRowEstimate,
  nextCursorOf,
  readRow,
} from "./compile";
import { classifyConnectionError } from "./connect";
import { introspectSchemas } from "./introspect";
import type { Operations } from "./operation";
import { firstNumber, firstRow, matchIn } from "./operation";
import type { SqlQuery } from "./sql";
import { missingFunctionsSql, PROVE_FUNCTIONS, WRITE_FUNCTIONS } from "./transaction";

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
 * What a connection test reads: the server's version, whether it only allows reads, whether the
 * role is overprivileged, and which of the functions this access needs (a write's or, read-only,
 * a prove's: `transaction.ts`) it can't run.
 */
const testQuery = (needed: readonly string[]): SqlQuery => ({
  params: [],
  text: `SELECT current_setting('server_version_num') AS "version",
  (pg_is_in_recovery() OR current_setting('default_transaction_read_only') = 'on')::text AS "read_only",
  coalesce((SELECT (rolsuper OR rolbypassrls)::text FROM pg_catalog.pg_roles WHERE rolname = current_user), 'false') AS "overprivileged",
  ${missingFunctionsSql(needed)} AS "missing"`,
});

const missingFunctionsWarning = (
  functions: string[],
  user: string,
  readWrite: boolean,
): ConnectionWarning => {
  const grants = functions.map((fn) => `GRANT EXECUTE ON FUNCTION ${fn} TO ${user};`).join(" ");
  return {
    code: "missing_functions",
    functions,
    message: readWrite
      ? `Record writes need functions this user can't run: ${functions.join(", ")}. Until they are granted (${grants}), edits, new records, deletes and fields stored in dataembed fail; reads still work.`
      : `Fields stored in dataembed need a function this user can't run: ${functions.join(", ")}. Until it is granted (${grants}), they can't be saved; reads still work.`,
  };
};

const OVERPRIVILEGED: ConnectionWarning = {
  code: "overprivileged",
  message:
    "This user is a superuser or bypasses row-level security. Create a dedicated role with access to just the tables you want in dataembed.",
};

/** A query in its own time zone, or in UTC when it names none. */
const withTimeZone = <T extends { timeZone: string }>(query: T): T =>
  query.timeZone ? query : { ...query, timeZone: "UTC" };

export const createPostgresReader = (operations: Operations): SourceReader => {
  const { options, run, target } = operations;
  const readWrite = options.accessMode === "read_write";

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
  const test = async (): Promise<TestConnectionResult> => {
    try {
      const facts = await run({}, (scope) =>
        firstRow(scope, testQuery(readWrite ? WRITE_FUNCTIONS : PROVE_FUNCTIONS)),
      );
      const missing = facts?.missing ? facts.missing.split(", ") : [];
      const warnings: ConnectionWarning[] = [];
      if (missing.length > 0) {
        warnings.push(missingFunctionsWarning(missing, target.user, readWrite));
      }
      if (facts?.overprivileged === "true") {
        warnings.push(OVERPRIVILEGED);
      }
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
    test,
  };
};
