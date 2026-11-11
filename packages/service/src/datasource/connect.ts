// The host is parsed by us (a postgres.js URL's query parameters become startup options), resolved
// once, checked against the SSRF blocklist, and the driver pointed at the pinned IP, so a DNS answer
// that changes between check and connect can't redirect us. TLS still verifies the host name.
import { lookup } from "node:dns/promises";
import { isIP } from "node:net";

import type { ConnectionErrorKind } from "@repo/contract/data-source/data-source-schema";
import type { PostgresSslMode } from "@repo/contract/data-source/postgres-connection";
import postgres from "postgres";

import { connectionError, DataSourceError } from "./errors";
import { isBlockedAddress } from "./ip-address";

/** `/` is a unix-socket path to postgres.js, `,` a host list, `@?#` URL syntax, `%` a zone id. */
const FORBIDDEN_HOST_CHARACTERS = /[\s/,@?#%\\\p{Cc}]/u;
const MAX_HOST_LENGTH = 253;

const CONNECTION_ERROR_MESSAGES: Record<ConnectionErrorKind, string> = {
  auth: "Authentication failed. Check the user name and password.",
  blocked_host:
    "This host resolves to a private or reserved network address, which data sources may not use.",
  database_not_found: "The database does not exist on this server.",
  permission: "This user is not allowed to connect to the database.",
  timeout: "The connection timed out.",
  tls: "The TLS connection failed. Check that the server accepts TLS connections and that its certificate is valid for this host — for a server whose certificate comes from its own CA, add that CA certificate.",
  unknown: "Couldn't connect to the database.",
  unreachable:
    "Couldn't reach the database server. Check the host and port, and that it accepts connections from the internet.",
};

const OWN_DATABASE_MESSAGE =
  "This is the database Dataembed itself runs on, so it can't be a data source. Connect a different database.";

/** Only whoever runs the server can act on this, so production doesn't show it to its users. */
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
 * run with DATA_SOURCE_ALLOW_PRIVATE_HOSTS. deployment: the deployment's own sample server, whose
 * address and TLS are its operator's call, in production too.
 */
export type HostTrust = "deployment" | "private" | "public";

interface ResolveHostOptions {
  lookup?: HostLookup;
  trust: HostTrust;
}

// `servername` (a DNS name: SNI and certificate check) or `host` (an IP literal: its IP SANs) names
// the identity to verify; `ca`, when given, is the only trust anchor.
type TlsOptions =
  | false
  | { ca?: string; host: string; rejectUnauthorized: true }
  | { ca?: string; rejectUnauthorized: true; servername: string };

const systemLookup: HostLookup = async (hostname) => {
  const results = await lookup(hostname, { all: true, order: "verbatim" });
  return results.map((result) => result.address);
};

const isProduction = () => process.env.NODE_ENV === "production";

const privateHostMessage = () =>
  isProduction()
    ? CONNECTION_ERROR_MESSAGES.blocked_host
    : `${CONNECTION_ERROR_MESSAGES.blocked_host} ${PRIVATE_HOST_HINT}`;

const blockedHost = (message = privateHostMessage()) => connectionError("blocked_host", message);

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

const ownLogin = (): HostLogin | null => {
  try {
    const url = new URL(process.env.POSTGRES_URL ?? "");
    return {
      database: decodeURIComponent(url.pathname.slice(1)),
      host: url.hostname.replaceAll(/^\[|\]$/gu, "").toLowerCase(),
      username: decodeURIComponent(url.username),
    };
  } catch {
    return null;
  }
};

// The host alone can't say: a shared pooler serves every tenant, told apart by user and database.
// This catches a mistake; an IP literal gets past it. Our database's credentials keep people out.
const isOwnLogin = ({ database, host, username }: HostLogin) => {
  const own = ownLogin();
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
  if (checked && isOwnLogin({ ...login, host: hostname })) {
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
    throw blockedHost();
  }
  const resolved: ResolvedHost = { address, addresses, servername: literal ? null : hostname };
  return resolved;
};

// `ca` replaces the system CAs, as libpq's `sslrootcert` does. Because we connect to a pinned IP,
// the identity is passed explicitly, never Node's `localhost` fallback.
export const tlsOptionsFor = (
  sslMode: PostgresSslMode,
  target: Pick<ResolvedHost, "address" | "servername">,
  ca: string | null,
  trust: HostTrust,
  production = isProduction(),
): TlsOptions => {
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
      return false;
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

const kindOfServerError = (error: postgres.PostgresError): ConnectionErrorKind => {
  switch (error.code) {
    case "28P01":
    case "28000": {
      // "no pg_hba.conf entry … no encryption" is a TLS-mode problem, not bad credentials.
      return /\b(?:SSL|encryption)\b/u.test(error.message) ? "tls" : "auth";
    }
    case "3D000": {
      return "database_not_found";
    }
    case "42501": {
      return "permission";
    }
    case "57014": {
      return "timeout";
    }
    case "57P03": {
      return "unreachable";
    }
    default: {
      return "unknown";
    }
  }
};

const kindOfCode = (code: string): ConnectionErrorKind => {
  if (TIMEOUT_CODES.has(code)) {
    return "timeout";
  }
  if (UNREACHABLE_CODES.has(code)) {
    return "unreachable";
  }
  if (TLS_CODES.has(code) || code.startsWith("ERR_TLS_") || code.startsWith("ERR_SSL_")) {
    return "tls";
  }
  return "unknown";
};

// A server that doesn't speak SSL answers our SSLRequest with "N", and the handshake dies with a
// plain socket reset: a TLS-mode problem, not an unreachable host.
const isTlsHandshakeReset = (error: Error & { code: string }) =>
  error.code === "ECONNRESET" && /secure TLS connection/u.test(error.message);

export const classifyConnectionError = (error: Error) => {
  if (error instanceof DataSourceError && error.connectionKind !== null) {
    return { kind: error.connectionKind, message: error.message };
  }
  let kind: ConnectionErrorKind = "unknown";
  if (error instanceof postgres.PostgresError) {
    kind = kindOfServerError(error);
  } else if (hasErrorCode(error)) {
    kind = isTlsHandshakeReset(error) ? "tls" : kindOfCode(error.code);
  }
  return { kind, message: CONNECTION_ERROR_MESSAGES[kind] };
};

export const isConnectionFailure = (error: Error) =>
  !(error instanceof postgres.PostgresError) &&
  hasErrorCode(error) &&
  kindOfCode(error.code) !== "unknown";
