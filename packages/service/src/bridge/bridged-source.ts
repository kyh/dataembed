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

/**
 * A local source: every statement the server compiles runs on its bridge's computer, which signs
 * in with the password saved there. A read-only source's connection there refuses writes too.
 */
export const createBridgedSource = (
  route: BridgeRoute,
  settings: Pick<PostgresConnection, "ca" | "database" | "sslMode" | "username">,
  accessMode: AccessMode,
) => {
  const begin: BridgedBegin = {
    login: {
      ca: settings.ca,
      database: settings.database,
      sslMode: settings.sslMode,
      user: settings.username,
    },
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
