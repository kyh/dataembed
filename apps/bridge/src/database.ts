import { isIP } from "node:net";

import type { BridgedLogin, ServerError } from "@repo/contract/bridge/bridge-protocol";
import type { CloseReason } from "@repo/contract/bridge/bridge-frames";
import postgres from "postgres";
import { z } from "zod";

import { TargetRefusedError } from "./host-check";

const CONNECT_TIMEOUT_S = 8;
const APPLICATION_NAME = "dataembed-bridge";

const ignore = () => null;

/** Why a login the database asked a password of has none here: saved on this computer, or nowhere. */
export const noPassword = (login: BridgedLogin) =>
  ({
    code: "NO_PASSWORD",
    message: `No password is saved on this computer for ${login.user} on ${login.database}: save it with pnpm bridge password (or in the Mac app).`,
  }) satisfies CloseReason;

interface TlsSettings {
  ca?: string;
  host?: string;
  rejectUnauthorized: true;
  servername?: string;
}

/** One connection to `address`, as `login`, which refuses writes when `readOnly`. */
export const connectTo = (
  where: { address: string; host: string; port: number },
  login: BridgedLogin,
  password: string | null,
  readOnly: boolean,
) => {
  const tls: TlsSettings = {
    rejectUnauthorized: true,
  };

  if (isIP(where.host) === 0) {
    tls.servername = where.host;
  } else {
    tls.host = where.address;
  }

  if (login.ca !== null) {
    tls.ca = login.ca;
  }

  return postgres({
    connect_timeout: CONNECT_TIMEOUT_S,
    connection: readOnly
      ? { application_name: APPLICATION_NAME, default_transaction_read_only: true }
      : { application_name: APPLICATION_NAME },
    database: login.database,
    fetch_types: false,
    host: where.address,
    idle_timeout: 0,
    max: 1,
    onnotice: ignore,
    // WARNING: postgres.js calls `pass` in a promise it never awaits: it must not throw.
    pass: () => password ?? "",
    port: where.port,
    prepare: false,
    ssl: login.sslMode === "disable" ? false : tls,
    user: login.user,
  });
};

export type Connection = ReturnType<typeof connectTo>;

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

    return {
      code: "AUTH",
      message: `${error.message}. Save the right password on this computer: pnpm bridge password (or in the Mac app).`,
    } satisfies CloseReason;
  }

  const code = error instanceof TargetRefusedError ? error.code : coded.safeParse(error).data?.code;

  if (code !== undefined && (TLS_CODES.has(code) || code.startsWith("ERR_TLS_"))) {
    return { code: "TLS", message: error.message } satisfies CloseReason;
  }

  return { code: code ?? "ERROR", message: error.message } satisfies CloseReason;
};
