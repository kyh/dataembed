// Every option is set explicitly: postgres.js otherwise falls back to `PG*` environment variables
// (our own database's). An evicted pool drains: `end()` lets reserved transactions run to their own
// deadline. Date types parse as raw strings, never JS `Date`s in the server's zone.
import type { AccessMode } from "@repo/contract/data-source/data-source-schema";
import type { PostgresSslMode } from "@repo/contract/data-source/postgres-connection";
import postgres from "postgres";

import { env } from "../env";
import { connectionError, validationError } from "./errors";
import type { ResolvedHost } from "./connect";
import { resolveHost, tlsOptionsFor } from "./connect";
import { DEADLINE_GRACE_MS } from "./limits";

export interface ExternalConnection {
  accessMode: AccessMode;
  ca: string | null;
  cacheKey: string;
  database: string;
  host: string;
  maxConnections: number;
  password: () => string;
  port: number;
  sslMode: PostgresSslMode;
  statementTimeoutMs: number;
  username: string;
}

const DATE_OID = 1082;
const TIMESTAMP_OID = 1114;
const TIMESTAMPTZ_OID = 1184;

const rawDateTimeTypes = {
  rawDateTime: {
    from: [DATE_OID, TIMESTAMP_OID, TIMESTAMPTZ_OID],
    parse: (raw: string) => raw,
    serialize: (value: string) => value,
    to: TIMESTAMPTZ_OID,
  },
};

type RawDateTimeTypes = typeof rawDateTimeTypes;

export type DataSourceSql = postgres.Sql<{ rawDateTime: string }>;

const MAX_EXTERNAL_POOLS = 50;
const MAX_POOL_CONNECTIONS = 10;
const CONNECT_TIMEOUT_S = 8;
const SIDE_CONNECT_TIMEOUT_S = 2;
const IDLE_TIMEOUT_S = 10;
const MAX_LIFETIME_S = 300;
const KEEP_ALIVE_S = 60;
const CLOSE_TIMEOUT_S = 2;
const RESOLVE_TTL_MS = 5 * 60_000;
const APPLICATION_NAME = "dataembed";

const ignore = () => {
  // Intentionally empty.
};

const reconnectBackoff = (attempt: number) =>
  (0.5 + Math.random() / 2) * Math.min(3 ** attempt / 100, 20);

const sharedOptions = {
  connect_timeout: CONNECT_TIMEOUT_S,
  connection: { application_name: APPLICATION_NAME },
  // The data-source layer selects and binds every value as text, so the driver never needs the
  // server's array types: skip the catalog query on each new connection.
  fetch_types: false,
  idle_timeout: IDLE_TIMEOUT_S,
  max_lifetime: MAX_LIFETIME_S,
  onnotice: ignore,
  prepare: false,
  types: rawDateTimeTypes,
} satisfies postgres.Options<RawDateTimeTypes>;

const requireText = (value: string, label: string) => {
  if (value.trim().length === 0) {
    throw validationError(`${label} is required.`);
  }
  return value;
};

type PoolSizing = "pool" | "side";

const createExternalSql = (
  connection: ExternalConnection,
  target: ResolvedHost,
  { sizing = "pool", trusted = false }: { sizing?: PoolSizing; trusted?: boolean } = {},
): DataSourceSql => {
  if (!Number.isInteger(connection.port) || connection.port < 1 || connection.port > 65_535) {
    throw validationError("Port must be between 1 and 65535.");
  }
  const side = sizing === "side";
  const options: postgres.Options<RawDateTimeTypes> = {
    ...sharedOptions,
    backoff: reconnectBackoff,
    connect_timeout: side ? SIDE_CONNECT_TIMEOUT_S : CONNECT_TIMEOUT_S,
    database: requireText(connection.database, "Database"),
    debug: false,
    keep_alive: KEEP_ALIVE_S,
    max: side
      ? 1
      : Math.min(Math.max(1, Math.trunc(connection.maxConnections)), MAX_POOL_CONNECTIONS),
    // A function, so an empty password never falls back to PGPASSWORD.
    pass: connection.password,
    publications: "alltables",
    // A trusted server's TLS is its operator's call, in production too.
    ssl: tlsOptionsFor(connection.sslMode, target, connection.ca, trusted ? false : undefined),
    user: requireText(connection.username, "User"),
  };
  // Host/port arrays: postgres.js takes them (its `Options` type narrows to scalars), and only they
  // survive an IPv6 literal. `sslnegotiation`/`max_pipeline` are named to stop the PG* fallbacks.
  return postgres(
    Object.assign(options, {
      host: [target.address],
      max_pipeline: 100,
      port: [connection.port],
      sslnegotiation: null,
    }),
  );
};

/** Their own deadline, so the eviction cuts none off. */
const drainSecondsOf = (connection: ExternalConnection) =>
  Math.ceil((connection.statementTimeoutMs + DEADLINE_GRACE_MS) / 1000);

interface PoolEntry {
  checkedAt: number;
  drainS: number;
  ready: Promise<{ sql: DataSourceSql; target: ResolvedHost }>;
}

const pools = new Map<string, PoolEntry>();

const endEntry = async (entry: PoolEntry, timeout: number) => {
  try {
    const { sql } = await entry.ready;
    await sql.end({ timeout });
  } catch {
    // The pool never opened (or already failed): nothing to close.
  }
};

const removeEntry = (cacheKey: string, entry: PoolEntry, timeout = entry.drainS) => {
  if (pools.get(cacheKey) === entry) {
    pools.delete(cacheKey);
  }
  return endEntry(entry, timeout);
};

const trimToCapacity = () => {
  for (const [cacheKey, entry] of pools) {
    if (pools.size <= MAX_EXTERNAL_POOLS) {
      return;
    }
    void removeEntry(cacheKey, entry);
  }
};

interface HostPolicy {
  allowPrivate: boolean;
  trusted: boolean;
}

const hostPolicyOf = (options: ExternalPoolOptions): HostPolicy => {
  const trusted = options.trusted === true;
  return {
    allowPrivate: trusted || (options.allowPrivateHosts ?? env.DATA_SOURCE_ALLOW_PRIVATE_HOSTS),
    trusted,
  };
};

const openPool = async (connection: ExternalConnection, policy: HostPolicy) => {
  const target = await resolveHost(connection, { allowPrivate: policy.allowPrivate });
  return { sql: createExternalSql(connection, target, { trusted: policy.trusted }), target };
};

const forgetOnFailure = async (cacheKey: string, entry: PoolEntry) => {
  try {
    await entry.ready;
  } catch {
    if (pools.get(cacheKey) === entry) {
      pools.delete(cacheKey);
    }
  }
};

const openEntry = (connection: ExternalConnection, policy: HostPolicy) => {
  const entry: PoolEntry = {
    checkedAt: Date.now(),
    drainS: drainSecondsOf(connection),
    ready: openPool(connection, policy),
  };
  pools.set(connection.cacheKey, entry);
  void forgetOnFailure(connection.cacheKey, entry);
  trimToCapacity();
  return entry;
};

const revalidate = async (
  connection: ExternalConnection,
  entry: PoolEntry,
  allowPrivate: boolean,
) => {
  entry.checkedAt = Date.now();
  try {
    const [{ target }, fresh] = await Promise.all([
      entry.ready,
      resolveHost(connection, { allowPrivate }),
    ]);
    return fresh.addresses.includes(target.address);
  } catch (error) {
    void removeEntry(connection.cacheKey, entry);
    throw error;
  }
};

export interface ExternalPoolOptions {
  allowPrivateHosts?: boolean;
  /** The deployment's own server (the sample's): its host may be private and its TLS off. */
  trusted?: boolean;
}

export const getExternalPool = async (
  connection: ExternalConnection,
  options: ExternalPoolOptions = {},
) => {
  const policy = hostPolicyOf(options);
  let entry = pools.get(connection.cacheKey);
  if (entry && Date.now() - entry.checkedAt > RESOLVE_TTL_MS) {
    const stillValid = await revalidate(connection, entry, policy.allowPrivate);
    if (!stillValid) {
      void removeEntry(connection.cacheKey, entry);
      entry = undefined;
    }
  }
  if (entry) {
    // Re-insert to mark it most recently used.
    pools.delete(connection.cacheKey);
    pools.set(connection.cacheKey, entry);
  } else {
    entry = openEntry(connection, policy);
  }
  const { sql } = await entry.ready;
  return sql;
};

export const evictExternalPool = async (cacheKey: string) => {
  const entry = pools.get(cacheKey);
  if (entry) {
    await removeEntry(cacheKey, entry);
  }
};

export const closeExternalPools = async () => {
  const entries = [...pools.entries()];
  pools.clear();
  await Promise.all(entries.map(([, entry]) => endEntry(entry, CLOSE_TIMEOUT_S)));
};

export type SideTarget =
  | { kind: "app" }
  | { connection: ExternalConnection; kind: "external"; options: ExternalPoolOptions };

const sideAddressOf = async (connection: ExternalConnection, options: ExternalPoolOptions) => {
  const entry = pools.get(connection.cacheKey);
  if (entry) {
    try {
      const { target } = await entry.ready;
      return target;
    } catch {
      // The pool never opened: resolve the host below.
    }
  }
  return await resolveHost(connection, { allowPrivate: hostPolicyOf(options).allowPrivate });
};

/** Our database's URL, read when used (tests point `POSTGRES_URL` elsewhere at runtime). */
const appDatabaseUrl = () => {
  const url = process.env.POSTGRES_URL;
  if (!url) {
    throw connectionError("unknown", "POSTGRES_URL is not set.");
  }
  return url;
};

const openSide = async (target: SideTarget): Promise<DataSourceSql> => {
  if (target.kind === "external") {
    const address = await sideAddressOf(target.connection, target.options);
    return createExternalSql(target.connection, address, {
      sizing: "side",
      trusted: hostPolicyOf(target.options).trusted,
    });
  }
  return postgres(appDatabaseUrl(), {
    ...sharedOptions,
    connect_timeout: SIDE_CONNECT_TIMEOUT_S,
    max: 1,
  });
};

/** For work that must not wait behind, or be lost with, the pool's connections. */
export const withSideConnection = async <T>(
  target: SideTarget,
  work: (sql: DataSourceSql) => Promise<T>,
) => {
  const sql = await openSide(target);
  try {
    return await work(sql);
  } finally {
    await sql.end({ timeout: 0 });
  }
};
