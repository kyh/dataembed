// Only this module holds the sample server's admin connection; a workspace reaches its sample as an
// ordinary data source, logging in as its role. The role's password is derived from the
// workspace's id, so two builds racing each other agree on it.
import { createHash, createHmac } from "node:crypto";

import type { PostgresConnection } from "@repo/contract/data-source/postgres-connection";
import { ORPCError } from "@orpc/server";

import { deriveSecret } from "../crypto/derive-secret";
import { DDL_STATEMENT_TIMEOUT_MS } from "../datasource/limits";
import type { ExternalConnection } from "../datasource/pool-cache";
import { getExternalPool } from "../datasource/pool-cache";
import { env } from "../env";
import { buildSampleStatements, dropSampleStatements } from "./sample-sql";

export interface SampleServer {
  admin: { password: string; username: string };
  connection: Omit<PostgresConnection, "username">;
}

/** TLS as `sslmode` says; when it says nothing, verify-full with a CA and off without one. */
export const sampleServerOf = (url: string, ca: string | null): SampleServer => {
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
  };
};

const configuredServer = () =>
  env.SAMPLE_DATABASE_URL === undefined
    ? null
    : sampleServerOf(env.SAMPLE_DATABASE_URL, env.SAMPLE_DATABASE_CA ?? null);

export const sampleAvailable = () => env.SAMPLE_DATABASE_URL !== undefined;

export const sampleName = (organizationId: string) =>
  `sample_${createHash("sha256").update(organizationId).digest("hex").slice(0, 16)}`;

const samplePassword = (organizationId: string) =>
  createHmac("sha256", deriveSecret("sample-role")).update(organizationId).digest("base64url");

/** Two connections at most: builds are rare and short. */
const adminOf = (server: SampleServer): ExternalConnection => ({
  ...server.connection,
  accessMode: "schema_write",
  cacheKey: "sample-admin",
  maxConnections: 2,
  password: () => server.admin.password,
  statementTimeoutMs: DDL_STATEMENT_TIMEOUT_MS,
  trust: "deployment",
  username: server.admin.username,
});

const unavailable = () =>
  new ORPCError("PRECONDITION_FAILED", {
    message: "This server has no sample database (SAMPLE_DATABASE_URL isn't set).",
  });

const runAll = async (server: SampleServer, statements: readonly string[]) => {
  if (server.connection.sslMode === "disable" && process.env.NODE_ENV === "production") {
    // Allowed (a local or CI server needs it), but a hosted one would then see the admin's and
    // every sample role's password in plaintext.
    console.warn(
      "[sample] The sample server is reached without TLS: set SAMPLE_DATABASE_CA, or sslmode in SAMPLE_DATABASE_URL, unless it is local.",
    );
  }
  try {
    const admin = await getExternalPool(adminOf(server));
    await admin.begin((tx) => statements.map((statement) => tx.unsafe(statement)));
  } catch (error) {
    throw new ORPCError("SERVICE_UNAVAILABLE", {
      cause: error,
      message: "The sample database couldn't be built right now. Try again in a moment.",
    });
  }
};

export const buildSample = async (organizationId: string, sql: string) => {
  const server = configuredServer();
  if (server === null) {
    throw unavailable();
  }
  const { database } = server.connection;
  const name = sampleName(organizationId);
  const password = samplePassword(organizationId);
  await runAll(
    server,
    buildSampleStatements({ builtAt: new Date(), database, name, password, sql }),
  );
  const connection: PostgresConnection = { ...server.connection, username: name };
  return { connection, password, schema: name };
};

export const dropSample = async (organizationId: string, builtBy = new Date()) => {
  const server = configuredServer();
  if (server !== null) {
    await runAll(server, dropSampleStatements(sampleName(organizationId), builtBy));
  }
};
