/**
 * postgres.js pools for data sources.
 *
 * External pools live in a module-level LRU keyed by `ExternalConnection.cacheKey`
 * (`<dataSourceId>:<secretVersion>`, so rotating credentials retires the old pool), capped at
 * `MAX_EXTERNAL_POOLS`. Each connects to the address `resolveHost` pinned and re-resolves the
 * host every few minutes, replacing the pool when DNS moved. Every option is set explicitly:
 * postgres.js otherwise falls back to `PG*` environment variables (our own database's).
 *
 * The managed pool is one small pool on `POSTGRES_URL` (our database), shared by the workspace
 * databases (every workspace's managed source, each held to a share of it: see
 * `kinds/managed.ts`) and the schema manager.
 *
 * An evicted pool drains: postgres.js `end()` lets the transactions it reserved run to their own
 * end (each has its deadline), and only new calls open a new pool. A transaction whose outcome
 * must be learned after its connection broke (`outcome.ts`) does so on a dedicated connection
 * (`withSideConnection`), never through a pool a connection failure may have ended or that may
 * queue it behind a dead connection.
 *
 * Both parse `date`/`timestamp`/`timestamptz` as raw strings (never JS `Date`s in the server's
 * zone); `int8`/`numeric` already arrive as strings. Statements select text anyway.
 */
import type { AccessMode } from "@repo/contract/data-source/data-source-schema";
import type { PostgresSslMode } from "@repo/contract/data-source/kinds/postgres";
import postgres from "postgres";

import { env } from "../../env";
import { connectionError, validationError } from "../errors";
import type { ResolvedHost } from "./connect";
import { resolveHost, tlsOptionsFor } from "./connect";
import { DEADLINE_GRACE_MS } from "./limits";

/** Connection settings for a customer database. The password is resolved lazily. */
export interface ExternalConnection {
  accessMode: AccessMode;
  /** PEM CA certificate(s) that alone are trusted under `verify-full`; null: the system CAs. */
  ca: string | null;
  /** Pool cache key: `<dataSourceId>:<secretVersion>`. */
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

/** A pool (or transaction-capable client) as the data-source layer uses it. */
export type DataSourceSql = postgres.Sql<{ rawDateTime: string }>;

const MAX_EXTERNAL_POOLS = 50;
/** Hard ceiling on one external pool's size, whatever the data source asks for. */
const MAX_POOL_CONNECTIONS = 10;
/** Connections of the managed pool (see `kinds/managed.ts` for each workspace's share). */
export const MANAGED_POOL_SIZE = 4;
const CONNECT_TIMEOUT_S = 8;
/** A dedicated connection gives up connecting after this long (it is one try of a budget). */
const SIDE_CONNECT_TIMEOUT_S = 2;
const IDLE_TIMEOUT_S = 10;
const MAX_LIFETIME_S = 300;
const KEEP_ALIVE_S = 60;
/** How long closing every pool (tests, shutdown) waits for their queries. */
const CLOSE_TIMEOUT_S = 2;
const RESOLVE_TTL_MS = 5 * 60_000;
const APPLICATION_NAME = "dataembed";

/** Server notices are not surfaced. */
const ignore = () => {
  // Intentionally empty.
};

/** Exponential reconnect backoff with jitter (postgres.js' default curve). */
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

/** How a pool is sized: the source's own pool, or one dedicated connection. */
type PoolSizing = "pool" | "side";

const createExternalSql = (
  connection: ExternalConnection,
  target: ResolvedHost,
  sizing: PoolSizing = "pool",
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
    ssl: tlsOptionsFor(connection.sslMode, target, connection.ca),
    user: requireText(connection.username, "User"),
  };
  // postgres.js accepts host/port arrays (its BaseOptions documents them; `Options` narrows the
  // type to scalars), and arrays are the only form that survives an IPv6 literal: the scalar form
  // is split on ":". `sslnegotiation`/`max_pipeline` are runtime options missing from the types;
  // naming them stops the PGSSLNEGOTIATION / PGMAX_PIPELINE fallbacks.
  return postgres(
    Object.assign(options, {
      host: [target.address],
      max_pipeline: 100,
      port: [connection.port],
      sslnegotiation: null,
    }),
  );
};

/**
 * How long ending a source's pool waits for its transactions (seconds): their own deadline, the
 * statement timeout plus `DEADLINE_GRACE_MS`, so none is cut off by the eviction.
 */
const drainSecondsOf = (connection: ExternalConnection) =>
  Math.ceil((connection.statementTimeoutMs + DEADLINE_GRACE_MS) / 1000);

interface PoolEntry {
  /** When the host was last resolved. */
  checkedAt: number;
  /** How long ending the pool waits for the transactions in it (`drainSecondsOf`). */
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

/** Forgets a pool at once (new calls open another) and ends it once it drained. */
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

const openPool = async (connection: ExternalConnection, allowPrivate: boolean) => {
  const target = await resolveHost(connection.host, { allowPrivate });
  return { sql: createExternalSql(connection, target), target };
};

/** A pool that failed to open is forgotten, so the next call retries from scratch. */
const forgetOnFailure = async (cacheKey: string, entry: PoolEntry) => {
  try {
    await entry.ready;
  } catch {
    if (pools.get(cacheKey) === entry) {
      pools.delete(cacheKey);
    }
  }
};

const openEntry = (connection: ExternalConnection, allowPrivate: boolean) => {
  const entry: PoolEntry = {
    checkedAt: Date.now(),
    drainS: drainSecondsOf(connection),
    ready: openPool(connection, allowPrivate),
  };
  pools.set(connection.cacheKey, entry);
  void forgetOnFailure(connection.cacheKey, entry);
  trimToCapacity();
  return entry;
};

/** Re-resolves a pool's host; drops the pool when DNS no longer lists its pinned address. */
const revalidate = async (
  connection: ExternalConnection,
  entry: PoolEntry,
  allowPrivate: boolean,
) => {
  entry.checkedAt = Date.now();
  try {
    const [{ target }, fresh] = await Promise.all([
      entry.ready,
      resolveHost(connection.host, { allowPrivate }),
    ]);
    return fresh.addresses.includes(target.address);
  } catch (error) {
    void removeEntry(connection.cacheKey, entry);
    throw error;
  }
};

export interface ExternalPoolOptions {
  /** Defaults to `DATA_SOURCE_ALLOW_PRIVATE_HOSTS`. */
  allowPrivateHosts?: boolean;
}

/**
 * The pool for a customer database, created (host validated, resolved, SSRF-checked, pinned) on
 * first use. Throws a `connection` `DataSourceError` for blocked or unresolvable hosts.
 */
export const getExternalPool = async (
  connection: ExternalConnection,
  options: ExternalPoolOptions = {},
) => {
  const allowPrivate = options.allowPrivateHosts ?? env.DATA_SOURCE_ALLOW_PRIVATE_HOSTS;
  let entry = pools.get(connection.cacheKey);
  if (entry && Date.now() - entry.checkedAt > RESOLVE_TTL_MS) {
    const stillValid = await revalidate(connection, entry, allowPrivate);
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
    entry = openEntry(connection, allowPrivate);
  }
  const { sql } = await entry.ready;
  return sql;
};

/**
 * Forgets one external pool at once (credentials changed, source deleted, connection lost) and
 * ends it once the transactions in it ran to their own end; settles then.
 */
export const evictExternalPool = async (cacheKey: string) => {
  const entry = pools.get(cacheKey);
  if (entry) {
    await removeEntry(cacheKey, entry);
  }
};

/** Closes every external pool (tests). */
export const closeExternalPools = async () => {
  const entries = [...pools.entries()];
  pools.clear();
  await Promise.all(entries.map(([, entry]) => endEntry(entry, CLOSE_TIMEOUT_S)));
};

/** Where a dedicated connection goes: our database, or a customer's (as its pool does). */
export type SideTarget =
  | { kind: "app" }
  | { connection: ExternalConnection; kind: "external"; options: ExternalPoolOptions };

/**
 * The server a side target reaches, as an endpoint: what a transaction's identity falls back to
 * when the role can't read the server's system identifier (see `postgres/outcome.ts`).
 */
export const endpointOf = (target: SideTarget) =>
  target.kind === "app"
    ? "target:managed"
    : `target:${target.connection.host}:${target.connection.port}/${target.connection.database}`;

/** A customer database's pinned address: its pool's, or resolved (and checked) afresh. */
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
  return await resolveHost(connection.host, {
    allowPrivate: options.allowPrivateHosts ?? env.DATA_SOURCE_ALLOW_PRIVATE_HOSTS,
  });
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
    return createExternalSql(target.connection, address, "side");
  }
  return postgres(appDatabaseUrl(), {
    ...sharedOptions,
    connect_timeout: SIDE_CONNECT_TIMEOUT_S,
    max: 1,
  });
};

/**
 * Runs `work` on one connection of its own to `target`'s server (a customer's: its pinned
 * address and TLS; ours: `POSTGRES_URL`), connecting within 2 s per try, and ends it once `work`
 * settled. For ending a transaction on the server and reading its outcome, which must not wait
 * behind, or be lost with, the pool's connections.
 */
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

let managedPool: DataSourceSql | null = null;

/** The pool on our own database (`POSTGRES_URL`), for managed sources and their DDL. */
export const getManagedPool = () => {
  managedPool ??= postgres(appDatabaseUrl(), {
    ...sharedOptions,
    // postgres.js 3.4.9's `reserve()` never hands over a connection it had to open without the
    // types fetch (its first ReadyForQuery returns before handing it over), and tests reserve
    // connections of this pool.
    fetch_types: true,
    max: MANAGED_POOL_SIZE,
  });
  return managedPool;
};

/** The role our database is reached as (`POSTGRES_URL`), for messages. */
const managedUser = () => {
  try {
    return decodeURIComponent(new URL(process.env.POSTGRES_URL ?? "").username) || "postgres";
  } catch {
    return "postgres";
  }
};

/**
 * Where transactions on our own database run (managed sources and their DDL): the managed pool,
 * and dedicated connections on `POSTGRES_URL`.
 */
export const managedTarget = () => ({
  side: { kind: "app" } satisfies SideTarget,
  sql: getManagedPool(),
  user: managedUser(),
});

/** Closes the managed pool (tests, shutdown); the next `getManagedPool` opens a new one. */
export const closeManagedPool = async () => {
  const pool = managedPool;
  managedPool = null;
  await pool?.end({ timeout: CLOSE_TIMEOUT_S });
};
