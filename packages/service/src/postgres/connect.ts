import { lookup } from "node:dns/promises";
import { isIP } from "node:net";

import type { ConnectionErrorKind } from "@repo/contract/data-source/data-source-schema";
import type { PostgresSslMode } from "@repo/contract/data-source/postgres-connection";
import postgres from "postgres";

import { env } from "../env.ts";
import { CONNECTION_ERROR_MESSAGES, connectionError } from "./errors.ts";
import { isBlockedAddress } from "./ip-address.ts";

const FORBIDDEN_HOST_CHARACTERS = /[\s/,@?#%\\\p{Cc}]/u;
const MAX_HOST_LENGTH = 253;

const OWN_DATABASE_MESSAGE =
  "This is the database Dataembed itself runs on, so it can't be a data source. Connect a different database.";

const PRIVATE_HOST_HINT =
  "To connect one in development, set DATA_SOURCE_ALLOW_PRIVATE_HOSTS=true and restart the server.";

interface HostLogin {
  database: string;
  host: string;
  username: string;
}

export interface ResolvedHost {
  /** The IP literal the driver connects to; DNS is not consulted again. */
  address: string;
  addresses: string[];
  servername: string | null;
}

type HostLookup = (hostname: string) => Promise<string[]>;

/**
 * How far a host is trusted. public: one people entered. private: one people entered on a server
 * run with DATA_SOURCE_ALLOW_PRIVATE_HOSTS. deployment: our own database, which hosts the demos,
 * whose address and TLS are POSTGRES_URL's, in production too.
 */
export type HostTrust = "deployment" | "private" | "public";

/** A source's TLS: a contract mode, or `require` (TLS, the certificate unchecked), only for our own database as POSTGRES_URL asks. */
export type SourceSslMode = PostgresSslMode | "require";

type DeploymentEnv = Pick<typeof env, "NODE_ENV" | "POSTGRES_URL">;

interface ResolveHostOptions {
  deployment?: DeploymentEnv;
  lookup?: HostLookup;
  trust: HostTrust;
}

type TlsOptions =
  | false
  | { rejectUnauthorized: false }
  | { ca?: string; host: string; rejectUnauthorized: true }
  | { ca?: string; rejectUnauthorized: true; servername: string };

const systemLookup: HostLookup = async (hostname) => {
  const results = await lookup(hostname, { all: true, order: "verbatim" });

  return results.map((result) => result.address);
};

const isProduction = ({ NODE_ENV }: Pick<DeploymentEnv, "NODE_ENV">) => NODE_ENV === "production";

const privateHostMessage = (deployment: DeploymentEnv) =>
  isProduction(deployment)
    ? CONNECTION_ERROR_MESSAGES.blocked_host
    : `${CONNECTION_ERROR_MESSAGES.blocked_host} ${PRIVATE_HOST_HINT}`;

const blockedHost = (message: string) => connectionError("blocked_host", message);

export const normalizeHost = (host: string) => {
  const trimmed = host.trim();
  const bracketed = trimmed.startsWith("[") && trimmed.endsWith("]");
  const candidate = bracketed ? trimmed.slice(1, -1) : trimmed;
  const isIpv6 = isIP(candidate) === 6;

  if (
    candidate.length === 0 ||
    candidate.length > MAX_HOST_LENGTH ||
    FORBIDDEN_HOST_CHARACTERS.test(candidate) ||
    /[[\]]/u.test(candidate) ||
    ((bracketed || candidate.includes(":")) && !isIpv6)
  ) {
    throw blockedHost("Host must be a bare host name or IP address.");
  }

  return candidate.toLowerCase();
};

const ownLogin = ({ POSTGRES_URL }: Pick<DeploymentEnv, "POSTGRES_URL">) => {
  try {
    const url = new URL(POSTGRES_URL ?? "");

    return {
      database: decodeURIComponent(url.pathname.slice(1)),
      host: url.hostname.replaceAll(/^\[|\]$/gu, "").toLowerCase(),
      username: decodeURIComponent(url.username),
    };
  } catch {
    return null;
  }
};

const isOwnLogin = ({ database, host, username }: HostLogin, deployment: DeploymentEnv) => {
  const own = ownLogin(deployment);

  return (
    own?.host === host &&
    (own.database === "" || own.database === database) &&
    (own.username === "" || own.username === username)
  );
};

export const resolveHost = async (login: HostLogin, options: ResolveHostOptions) => {
  const hostname = normalizeHost(login.host);
  const literal = isIP(hostname) !== 0;
  const checked = options.trust === "public";
  const deployment = options.deployment ?? env;

  if (checked && isOwnLogin({ ...login, host: hostname }, deployment)) {
    throw blockedHost(OWN_DATABASE_MESSAGE);
  }

  let addresses: string[] = [hostname];

  if (!literal) {
    try {
      addresses = await (options.lookup ?? systemLookup)(hostname);
    } catch (error) {
      throw connectionError(
        "unreachable",
        "Couldn't resolve the host name.",
        error instanceof Error ? error : undefined,
      );
    }
  }

  const [address] = addresses;

  if (address === undefined) {
    throw connectionError("unreachable", "Couldn't resolve the host name.");
  }

  if (checked && addresses.some(isBlockedAddress)) {
    throw blockedHost(privateHostMessage(deployment));
  }

  const resolved: ResolvedHost = { address, addresses, servername: literal ? null : hostname };

  return resolved;
};

export const tlsOptionsFor = (
  sslMode: SourceSslMode,
  target: Pick<ResolvedHost, "address" | "servername">,
  ca: string | null,
  trust: HostTrust,
  production = isProduction(env),
) => {
  const identity =
    target.servername === null ? { host: target.address } : { servername: target.servername };

  switch (sslMode) {
    case "verify-full": {
      const options: Exclude<TlsOptions, false> = { rejectUnauthorized: true, ...identity };

      if (ca !== null) {
        options.ca = ca;
      }

      return options;
    }

    case "disable": {
      if (production && trust !== "deployment") {
        throw connectionError("tls", "TLS cannot be disabled for data sources in production.");
      }

      return false satisfies TlsOptions;
    }

    case "require": {
      if (trust !== "deployment") {
        throw connectionError(
          "tls",
          "Only our own database is reached without checking its certificate.",
        );
      }

      return { rejectUnauthorized: false } satisfies TlsOptions;
    }

    default: {
      const unknownMode: never = sslMode;
      throw connectionError("tls", `Unsupported SSL mode "${String(unknownMode)}".`);
    }
  }
};

export const hasErrorCode = (error: Error): error is Error & { code: string } =>
  "code" in error && typeof error.code === "string";

const UNREACHABLE_CODES = new Set([
  "CONNECTION_CLOSED",
  "CONNECTION_DESTROYED",
  "CONNECTION_ENDED",
  "EAI_AGAIN",
  "ECONNABORTED",
  "ECONNREFUSED",
  "ECONNRESET",
  "EHOSTDOWN",
  "EHOSTUNREACH",
  "ENETUNREACH",
  "ENOTFOUND",
  "EPIPE",
]);

const TIMEOUT_CODES = new Set(["CONNECT_TIMEOUT", "ETIMEDOUT"]);

const TLS_CODES = new Set([
  "CERT_HAS_EXPIRED",
  "CERT_NOT_YET_VALID",
  "DEPTH_ZERO_SELF_SIGNED_CERT",
  "EPROTO",
  "HOSTNAME_MISMATCH",
  "SELF_SIGNED_CERT_IN_CHAIN",
  "UNABLE_TO_GET_ISSUER_CERT",
  "UNABLE_TO_GET_ISSUER_CERT_LOCALLY",
  "UNABLE_TO_VERIFY_LEAF_SIGNATURE",
]);

/** What a socket's or the driver's error code says of a connection; null for a code it doesn't know. */
export const kindOfCode = (code: string) => {
  if (TIMEOUT_CODES.has(code)) {
    return "timeout" satisfies ConnectionErrorKind | null;
  }

  if (UNREACHABLE_CODES.has(code)) {
    return "unreachable" satisfies ConnectionErrorKind | null;
  }

  if (TLS_CODES.has(code) || code.startsWith("ERR_TLS_") || code.startsWith("ERR_SSL_")) {
    return "tls" satisfies ConnectionErrorKind | null;
  }

  return null;
};

const isTlsHandshakeReset = (error: Error & { code: string }) =>
  error.code === "ECONNRESET" && /secure TLS connection/u.test(error.message);

/**
 * How the connection failed, when a socket's or the driver's own error says it did: null for
 * anything else, a server's error included (its SQLSTATE is `driver-error.ts`'s to read).
 */
export const connectionFailureOf = (error: Error) => {
  if (error instanceof postgres.PostgresError || !hasErrorCode(error)) {
    return null;
  }

  return isTlsHandshakeReset(error) ? "tls" : kindOfCode(error.code);
};
