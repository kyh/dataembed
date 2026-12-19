import { createHash, createHmac } from "node:crypto";

import { ORPCError } from "@orpc/server";
import type { PostgresConnection } from "@repo/contract/data-source/postgres-connection";

import { deriveSecret } from "../crypto/derive-secret.ts";
import { env } from "../env.ts";
import { DDL_STATEMENT_TIMEOUT_MS } from "../postgres/limits.ts";
import type { SourceConnection } from "../postgres/pool-cache.ts";
import { getSourcePool } from "../postgres/pool-cache.ts";
import { buildDemoStatements, dropDemoStatements } from "./demo-sql.ts";

export interface DemoServer {
  admin: { password: string; username: string };
  connection: Omit<PostgresConnection, "username">;
}

/** TLS as `sslmode` says; when it says nothing, verify-full with a CA and off without one. */
export const demoServerOf = (url: string, ca: string | null) => {
  const parsed = new URL(url);
  const sslmode = parsed.searchParams.get("sslmode");
  const tlsOff = sslmode === null ? ca === null : sslmode === "disable";

  return {
    admin: {
      password: decodeURIComponent(parsed.password),
      username: decodeURIComponent(parsed.username),
    },
    connection: {
      ca,
      database: decodeURIComponent(parsed.pathname.slice(1)) || "postgres",
      host: parsed.hostname.replaceAll(/^\[|\]$/gu, ""),
      port: Number(parsed.port || "5432"),
      sslMode: tlsOff ? "disable" : "verify-full",
    },
  } satisfies DemoServer;
};

const configuredServer = () =>
  env.SAMPLE_DATABASE_URL === undefined
    ? null
    : demoServerOf(env.SAMPLE_DATABASE_URL, env.SAMPLE_DATABASE_CA ?? null);

export const demoAvailable = () => env.SAMPLE_DATABASE_URL !== undefined;

/** The demo's schema and role: one per workspace and demo. */
export const demoName = (workspaceId: string, demoId: string) =>
  `demo_${createHash("sha256").update(workspaceId).digest("hex").slice(0, 16)}_${demoId.replaceAll("-", "_")}`;

const demoPassword = (workspaceId: string) =>
  createHmac("sha256", deriveSecret("demo-role")).update(workspaceId).digest("base64url");

const adminOf = (server: DemoServer) =>
  ({
    ...server.connection,
    accessMode: "read_write",
    cacheKey: "demo-admin",
    maxConnections: 2,
    password: () => server.admin.password,
    statementTimeoutMs: DDL_STATEMENT_TIMEOUT_MS,
    trust: "deployment",
    username: server.admin.username,
  }) satisfies SourceConnection;

const unavailable = () =>
  new ORPCError("PRECONDITION_FAILED", {
    message: "This server has no demo database (SAMPLE_DATABASE_URL isn't set).",
  });

const runAll = async (server: DemoServer, statements: readonly string[]) => {
  if (server.connection.sslMode === "disable" && env.NODE_ENV === "production") {
    console.warn(
      "[demo] The demo server is reached without TLS: set SAMPLE_DATABASE_CA, or sslmode in SAMPLE_DATABASE_URL, unless it is local.",
    );
  }

  try {
    const admin = await getSourcePool(adminOf(server));
    await admin.begin((tx) => statements.map(async (statement) => await tx.unsafe(statement)));
  } catch (error) {
    throw new ORPCError("SERVICE_UNAVAILABLE", {
      cause: error,
      message: "The demo database couldn't be built right now. Try again in a moment.",
    });
  }
};

export const buildDemo = async (workspaceId: string, demoId: string, sql: string) => {
  const server = configuredServer();

  if (server === null) {
    throw unavailable();
  }

  const { database } = server.connection;
  const name = demoName(workspaceId, demoId);
  const password = demoPassword(workspaceId);
  const builtAt = new Date();
  await runAll(server, buildDemoStatements({ builtAt, database, name, password, sql }));
  const connection: PostgresConnection = { ...server.connection, username: name };

  return { builtAt, connection, password, schema: name };
};

/** `name` is the demo's schema, as its data source holds it. */
export const dropDemo = async (name: string, builtBy = new Date()) => {
  const server = configuredServer();

  if (server !== null) {
    await runAll(server, dropDemoStatements(name, builtBy));
  }
};
