import type { LoginKey } from "@repo/contract/bridge/bridge-protocol";
import type { AccessMode } from "@repo/contract/data-source/data-source-schema";
import type { PostgresConnection } from "@repo/contract/data-source/postgres-connection";

import { runSchemaStatements } from "../postgres/ddl.ts";
import { queryError } from "../postgres/errors.ts";
import type { SourceHandle } from "../postgres/handle.ts";
import { STATEMENT_TIMEOUT_MS } from "../postgres/limits.ts";
import { operationsOf } from "../postgres/operation.ts";
import { createPostgresReader } from "../postgres/reader.ts";
import { explainSql, runReadOnlySql, runSqlScript } from "../postgres/sql-console.ts";
import { createPostgresWriter } from "../postgres/writer.ts";
import type { BridgeRoute } from "./bridge-session.ts";
import { openBridgeSession, serverErrorOf } from "./bridge-session.ts";
import type { BridgedBegin } from "./bridged-transaction.ts";
import { bridgedConsole, bridgedDriver } from "./bridged-transaction.ts";

type BridgedSettings = Pick<PostgresConnection, "ca" | "database" | "sslMode" | "username">;

const loginKeyOf = (route: BridgeRoute, settings: BridgedSettings) =>
  ({
    database: settings.database,
    host: route.target.host,
    port: route.target.port,
    user: settings.username,
  }) satisfies LoginKey;

/**
 * Hands `password` to the bridge, which keeps it for `login` on its computer (the Keychain, the
 * CLI's own file) and answers once it is saved: it crosses the relay once and is stored nowhere
 * here.
 */
export const keepPasswordOnBridge = async (
  route: BridgeRoute,
  login: LoginKey,
  password: string,
) => {
  const session = await openBridgeSession(route);

  try {
    const reply = await session.request([{ login, password, type: "password" }]);

    if (reply.type === "failed") {
      throw queryError(`${route.computer} couldn't keep the password: ${reply.error.message}`);
    }

    if (reply.type !== "accepted") {
      throw queryError("The bridge answered what this server didn't ask.");
    }
  } finally {
    await session.close();
  }
};

/**
 * A local source: every statement the server compiles runs on its bridge's computer, at the host
 * and port the source names there, signed in with the password kept on it. A read-only source's
 * connection there refuses writes too.
 */
export const createBridgedSource = (
  route: BridgeRoute,
  settings: BridgedSettings,
  accessMode: AccessMode,
) => {
  const begin: BridgedBegin = {
    login: { ...loginKeyOf(route, settings), ca: settings.ca, sslMode: settings.sslMode },
    readOnlySource: accessMode === "read_only",
  };

  const sqlConsole = bridgedConsole(route, begin);
  const driver = bridgedDriver(route, begin);

  const operations = operationsOf(
    { driver: () => driver },
    { accessMode, statementTimeoutMs: STATEMENT_TIMEOUT_MS },
  );

  return {
    applySchema: async (statements) => {
      await runSchemaStatements(operations, statements);
    },
    begin,
    kind: "bridged",
    read: async (work) => await operations.read(work),
    reader: createPostgresReader(operations),
    route,
    runCopy: async (job) => {
      const session = await openBridgeSession(route);

      const answer = async () => {
        try {
          return await session.request([{ job, type: "copy" }]);
        } catch (error) {
          console.warn("[copy] the bridge didn't answer a copy it may run", error);

          return null;
        }
      };

      try {
        const reply = await answer();

        if (reply === null) {
          return;
        }

        if (reply.type === "failed") {
          throw serverErrorOf(reply.error);
        }

        if (reply.type !== "accepted") {
          throw queryError("The bridge answered what this server didn't ask.");
        }
      } finally {
        await session.close();
      }
    },
    sql: async (text, options) => await runReadOnlySql(sqlConsole, text, options),
    sqlPlan: async (text, options) => await explainSql(sqlConsole, text, options),
    sqlScript: async (script, options) => await runSqlScript(sqlConsole, script, options),
    writer: createPostgresWriter(operations),
  } satisfies SourceHandle;
};
