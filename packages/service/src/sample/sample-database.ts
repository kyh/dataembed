// Only this module holds the sample server's admin connection; a workspace reaches its sample as an
// ordinary data source, logging in as its role. The role's password is derived from the
// workspace's id, so two builds racing each other agree on it.
import { createHash, createHmac } from "node:crypto";
import { isIP } from "node:net";

import type {
  PostgresConnection,
  PostgresSslMode,
} from "@repo/contract/data-source/postgres-connection";
import { ORPCError } from "@orpc/server";
import postgres from "postgres";

import { deriveSecret } from "../crypto/derive-secret";
import { tlsOptionsFor } from "../datasource/connect";
import { env } from "../env";
import { buildSampleStatements, dropSampleStatements } from "./sample-sql";

export interface SampleServer {
  admin: { password: string; username: string };
  ca: string | null;
  database: string;
  host: string;
  port: number;
  sslMode: PostgresSslMode;
  /** The pooler tenant its roles log in through (Supavisor's `<role>.<ref>`); null for none. */
  tenant: string | null;
}

/** TLS as `sslmode` says; when it says nothing, verify-full with a CA and off without one. */
export const sampleServerOf = (url: string, ca: string | null): SampleServer => {
  const parsed = new URL(url);
  const username = decodeURIComponent(parsed.username);
  const dot = username.indexOf(".");
  const sslmode = parsed.searchParams.get("sslmode");
  const tlsOff = sslmode === null ? ca === null : sslmode === "disable";
  return {
    admin: { password: decodeURIComponent(parsed.password), username },
    ca,
    database: decodeURIComponent(parsed.pathname.slice(1)) || "postgres",
    host: parsed.hostname.replaceAll(/^\[|\]$/gu, ""),
    port: Number(parsed.port || "5432"),
    sslMode: tlsOff ? "disable" : "verify-full",
    tenant: dot === -1 ? null : username.slice(dot + 1),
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

let admin: postgres.Sql | null = null;

/** Two connections at most: builds are rare and short. */
const adminOf = (server: SampleServer) => {
  if (admin === null) {
    if (server.sslMode === "disable" && process.env.NODE_ENV === "production") {
      // Allowed (a local or CI server needs it), but a hosted one would then see the admin's and
      // every sample role's password in plaintext.
      console.warn(
        "[sample] The sample server is reached without TLS: set SAMPLE_DATABASE_CA, or sslmode in SAMPLE_DATABASE_URL, unless it is local.",
      );
    }
    const servername = isIP(server.host) === 0 ? server.host : null;
    admin = postgres({
      connect_timeout: 10,
      database: server.database,
      host: server.host,
      idle_timeout: 30,
      max: 2,
      onnotice: () => null,
      password: server.admin.password,
      port: server.port,
      // Poolers in transaction mode can't keep a prepared statement.
      prepare: false,
      // The deployment's own server: its TLS is the operator's call, in production too.
      ssl: tlsOptionsFor(server.sslMode, { address: server.host, servername }, server.ca, false),
      username: server.admin.username,
    });
  }
  return admin;
};

export const closeSampleAdmin = async () => {
  const open = admin;
  admin = null;
  await open?.end({ timeout: 2 });
};

const unavailable = () =>
  new ORPCError("PRECONDITION_FAILED", {
    message: "This server has no sample database (SAMPLE_DATABASE_URL isn't set).",
  });

const runAll = async (server: SampleServer, statements: readonly string[]) => {
  try {
    await adminOf(server).begin(async (tx) => {
      for (const statement of statements) {
        await tx.unsafe(statement);
      }
    });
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
  const name = sampleName(organizationId);
  const password = samplePassword(organizationId);
  await runAll(
    server,
    buildSampleStatements({ builtAt: new Date(), database: server.database, name, password, sql }),
  );
  const connection: PostgresConnection = {
    ca: server.ca,
    database: server.database,
    host: server.host,
    port: server.port,
    sslMode: server.sslMode,
    username: server.tenant === null ? name : `${name}.${server.tenant}`,
  };
  return { connection, password, schema: name };
};

export const dropSample = async (organizationId: string, builtBy = new Date()) => {
  const server = configuredServer();
  if (server !== null) {
    await runAll(server, dropSampleStatements(sampleName(organizationId), builtBy));
  }
};
