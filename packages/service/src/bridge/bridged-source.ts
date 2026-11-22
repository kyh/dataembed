import type { LoginKey } from "@repo/contract/bridge/bridge-protocol";
import type { AccessMode } from "@repo/contract/data-source/data-source-schema";
import type { PostgresConnection } from "@repo/contract/data-source/postgres-connection";

import { runSchemaStatements } from "../postgres/ddl";
import { queryError } from "../postgres/errors";
import type { SourceHandle } from "../postgres/handle";
import { STATEMENT_TIMEOUT_MS } from "../postgres/limits";
import { operationsOf } from "../postgres/operation";
import { createPostgresReader } from "../postgres/reader";
import { createPostgresWriter } from "../postgres/writer";
import type { BridgeRoute } from "./bridge-session";
import { openBridgeSession, serverErrorOf } from "./bridge-session";
import { bridgedExplain, bridgedReadOnlySql, bridgedSqlScript } from "./bridged-console";
import type { BridgedBegin } from "./bridged-transaction";
import { bridgedDriver } from "./bridged-transaction";

const ignore = () => null;

type BridgedSettings = Pick<PostgresConnection, "ca" | "database" | "sslMode" | "username">;

/** What a local source's password is kept for on its computer. */
export const loginKeyOf = (route: BridgeRoute, settings: BridgedSettings) =>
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

  const where = { begin, route };
  const driver = bridgedDriver(route, begin);

  const operations = operationsOf(
    { driver: () => Promise.resolve(driver), forget: ignore },
    { accessMode, statementTimeoutMs: STATEMENT_TIMEOUT_MS },
  );

  return {
    applySchema: (statements) => runSchemaStatements(operations, statements),
    begin,
    kind: "bridged",
    read: (work) => operations.read(work),
    reader: createPostgresReader(operations),
    route,
    runCopy: async (job) => {
      const session = await openBridgeSession(route);

      try {
        const reply = await session.request([{ job, type: "copy" }]);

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
    sql: (text, options) => bridgedReadOnlySql(where, text, options),
    sqlPlan: (text, options) => bridgedExplain(where, text, options),
    sqlScript: (script, options) => bridgedSqlScript(where, script, options),
    writer: createPostgresWriter(operations),
  } satisfies SourceHandle;
};
