import { createHash, createHmac } from "node:crypto";

import { ORPCError } from "@orpc/server";
import type { PostgresConnection } from "@repo/contract/data-source/postgres-connection";
import { runInOrder } from "@repo/contract/run-in-order";
import { sql } from "@repo/db";
import { db } from "@repo/db/drizzle-client";

import { deriveSecret } from "../crypto/derive-secret.ts";
import { env } from "../env.ts";
import type { SourceSslMode } from "../postgres/connect.ts";
import { DDL_STATEMENT_TIMEOUT_MS } from "../postgres/limits.ts";
import { buildDemoStatements, DEMO_CONNECTION_LIMIT, dropDemoStatements } from "./demo-sql.ts";

const SSL_MODES = new Map<string | null, SourceSslMode>([
  [null, "disable"],
  ["disable", "disable"],
  ["verify-full", "verify-full"],
]);

/**
 * Where a demo's role signs in: our own database, as POSTGRES_URL reaches it. A pooler that names
 * its tenant after a dot in the user name (Supabase's) gets the same suffix on the role's.
 */
export const demoServerOf = (url: string) => {
  const parsed = new URL(url);
  const admin = decodeURIComponent(parsed.username);
  const dot = admin.indexOf(".");

  return {
    database: decodeURIComponent(parsed.pathname.slice(1)) || "postgres",
    host: parsed.hostname.replaceAll(/^\[|\]$/gu, ""),
    port: Number(parsed.port || "5432"),
    sslMode: SSL_MODES.get(parsed.searchParams.get("sslmode")) ?? "require",
    tenant: dot === -1 ? "" : admin.slice(dot),
  };
};

const ownServer = () => demoServerOf(env.POSTGRES_URL ?? "");

/** The demo's schema and role: one per workspace and demo. */
export const demoName = (workspaceId: string, demoId: string) =>
  `demo_${createHash("sha256").update(workspaceId).digest("hex").slice(0, 16)}_${demoId.replaceAll("-", "_")}`;

const demoPassword = (workspaceId: string) =>
  createHmac("sha256", deriveSecret("demo-role")).update(workspaceId).digest("base64url");

/** The connection a demo's source opens with: its role on our database, as POSTGRES_URL is now. */
export const demoConnectionOf = (role: string) => {
  const { tenant, ...server } = ownServer();

  return { ...server, ca: null, username: `${role}${tenant}` };
};

const runAll = async (statements: readonly string[]) => {
  try {
    await db.transaction(async (tx) => {
      await tx.execute(sql.raw("SET LOCAL client_min_messages = warning"));
      await tx.execute(
        sql.raw(`SET LOCAL statement_timeout = ${String(DDL_STATEMENT_TIMEOUT_MS)}`),
      );

      await runInOrder(statements, async (statement) => await tx.execute(sql.raw(statement)));
    });
  } catch (error) {
    throw new ORPCError("SERVICE_UNAVAILABLE", {
      cause: error,
      message: "The demo database couldn't be built right now. Try again in a moment.",
    });
  }
};

export const buildDemo = async (
  workspaceId: string,
  demoId: string,
  demoSql: string,
  connectionLimit = DEMO_CONNECTION_LIMIT,
) => {
  const { database } = ownServer();
  const name = demoName(workspaceId, demoId);
  const password = demoPassword(workspaceId);
  const builtAt = new Date();

  await runAll(
    buildDemoStatements({ builtAt, connectionLimit, database, name, password, sql: demoSql }),
  );

  const { sslMode, ...rest } = demoConnectionOf(name);

  const connection: PostgresConnection = {
    ...rest,
    sslMode: sslMode === "disable" ? "disable" : "verify-full",
  };

  return { builtAt, connection, password, schema: name };
};

/** `name` is the demo's schema, as its data source holds it. */
export const dropDemo = async (name: string, builtBy = new Date()) => {
  await runAll(dropDemoStatements(name, builtBy));
};
