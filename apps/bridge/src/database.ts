import { once } from "node:events";
import type { Socket } from "node:net";
import { connect, isIP } from "node:net";

import type { CloseReason } from "@repo/contract/bridge/bridge-frames";
import type { BridgedLogin, ServerError } from "@repo/contract/bridge/bridge-protocol";
import { bridgeClose } from "@repo/contract/bridge/bridge-protocol";
import postgres from "postgres";
import { z } from "zod";

import { TargetRefusedError } from "./host-check.ts";

const CONNECT_TIMEOUT_S = 8;
const APPLICATION_NAME = "dataembed-bridge";

const where = (login: BridgedLogin) =>
  `${login.user} on ${login.database} at ${login.host}:${login.port}`;

const noPassword = (login: BridgedLogin) =>
  bridgeClose(
    "NEEDS_SECRETS",
    `This computer has no password for ${where(login)}: enter it in dataembed, and it's kept here.`,
  );

interface TlsSettings {
  ca?: string;
  host?: string;
  rejectUnauthorized: true;
  servername?: string;
}

/**
 * One connection to `address`, what `login`'s host resolved to here, as `login`, which refuses
 * writes when `readOnly`.
 */
export const connectTo = (
  address: string,
  login: BridgedLogin,
  password: string | null,
  readOnly: boolean,
) => {
  const tls: TlsSettings = {
    rejectUnauthorized: true,
  };

  if (isIP(login.host) === 0) {
    tls.servername = login.host;
  } else {
    tls.host = address;
  }

  if (login.ca !== null) {
    tls.ca = login.ca;
  }

  const opened = new Set<Socket>();

  const options: postgres.Options<Record<string, never>> = {
    connect_timeout: CONNECT_TIMEOUT_S,
    connection: readOnly
      ? { application_name: APPLICATION_NAME, default_transaction_read_only: true }
      : { application_name: APPLICATION_NAME },
    database: login.database,
    fetch_types: false,
    host: address,
    idle_timeout: 0,
    max: 1,
    onnotice: (notice) => {
      void notice;
    },
    // WARNING: postgres.js calls `pass` in a promise it never awaits: it must not throw.
    pass: () => password ?? "",
    port: login.port,
    prepare: false,
    ssl: login.sslMode === "disable" ? false : tls,
    user: login.user,
  };

  const socket = async () => {
    const made = connect({ host: address, port: login.port });
    opened.add(made);
    made.once("close", () => {
      opened.delete(made);
    });

    try {
      await once(made, "connect", { signal: AbortSignal.timeout(CONNECT_TIMEOUT_S * 1000) });
    } catch (error) {
      made.destroy();
      throw error;
    }

    return made;
  };

  const sql = postgres(Object.assign(options, { socket }));
  sockets.set(sql, opened);

  return sql;
};

export type Connection = ReturnType<typeof connectTo>;

const sockets = new WeakMap<Connection, Set<Socket>>();

/**
 * Closes a connection at once, whatever it is doing. postgres.js's own `end` only half-closes its
 * socket, and a server streaming a COPY to a client that no longer reads never sees it go.
 */
export const destroyConnection = async (sql: Connection) => {
  for (const socket of sockets.get(sql) ?? []) {
    socket.destroy();
  }

  await sql.end({ timeout: 0 }).catch(() => null);
};

/**
 * postgres.js's own `simple: false`, which its types leave out: a statement by the extended
 * protocol, one statement however it reads, even with no parameters.
 */
export const EXTENDED = { prepare: false, simple: false };

const ERROR_FIELDS = [
  "column_name",
  "constraint_name",
  "data",
  "detail",
  "file",
  "hint",
  "internal_position",
  "internal_query",
  "line",
  "position",
  "routine",
  "schema_name",
  "severity",
  "severity_local",
  "table_name",
  "type_name",
  "where",
] as const;

/** Postgres's error, field by field, for the server to read as its own. */
export const serverErrorOf = (error: postgres.PostgresError) => {
  const fields: ServerError = { code: error.code, message: error.message };

  for (const name of ERROR_FIELDS) {
    const value = error[name];

    if (value !== undefined) {
      fields[name] = value;
    }
  }

  return fields;
};

const TLS_CODES = new Set([
  "CERT_HAS_EXPIRED",
  "DEPTH_ZERO_SELF_SIGNED_CERT",
  "EPROTO",
  "ERR_SSL_WRONG_VERSION_NUMBER",
  "HOSTNAME_MISMATCH",
  "SELF_SIGNED_CERT_IN_CHAIN",
  "UNABLE_TO_GET_ISSUER_CERT_LOCALLY",
  "UNABLE_TO_VERIFY_LEAF_SIGNATURE",
]);

const coded = z.object({ code: z.string() });

const AUTH_STATES = new Set(["28000", "28P01"]);

/**
 * Why a connection couldn't be made, as a close frame says it: a missing or wrong password, a
 * refused host, TLS, or the socket's own code.
 */
export const closeReasonOf = (error: Error, login: BridgedLogin, hadPassword: boolean) => {
  if (error instanceof postgres.PostgresError && AUTH_STATES.has(error.code)) {
    if (!hadPassword) {
      return noPassword(login);
    }

    return bridgeClose(
      "AUTH",
      `${error.message}. Enter the right password for ${where(login)} in dataembed, and it's kept on this computer.`,
    );
  }

  if (error instanceof TargetRefusedError) {
    return bridgeClose("BLOCKED", error.message);
  }

  const code = coded.safeParse(error).data?.code;

  if (code === undefined) {
    return bridgeClose("ERROR", error.message);
  }

  if (TLS_CODES.has(code) || code.startsWith("ERR_TLS_")) {
    return bridgeClose("TLS", error.message);
  }

  return { code, message: error.message } satisfies CloseReason;
};
