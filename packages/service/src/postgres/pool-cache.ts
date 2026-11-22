import type { AccessMode } from "@repo/contract/data-source/data-source-schema";
import type { PostgresSslMode } from "@repo/contract/data-source/postgres-connection";
import { LRUCache } from "lru-cache";
import postgres from "postgres";

import type { BridgeRoute } from "../bridge/bridge-socket";
import { assertBridgeOnline, openBridgeSocket } from "../bridge/bridge-socket";
import { assertBetween, connectionKindOf, validationError } from "./errors";
import type { HostTrust, ResolvedHost } from "./connect";
import { bridgedHost, resolveHost, tlsOptionsFor } from "./connect";
import { DEADLINE_GRACE_MS } from "./limits";

export interface ExternalConnection {
  accessMode: AccessMode;
  /**
   * The bridge that reaches the host from its own computer, which resolves it there: then `trust`
   * isn't consulted, and the host is never resolved or checked here.
   */
  bridge: BridgeRoute | null;
  ca: string | null;
  cacheKey: string;
  database: string;
  host: string;
  maxConnections: number;
  password: () => string;
  port: number;
  sslMode: PostgresSslMode;
  statementTimeoutMs: number;
  trust: HostTrust;
  username: string;
}

export type DataSourceSql = postgres.Sql;

const MAX_EXTERNAL_POOLS = 50;
const MAX_POOL_CONNECTIONS = 10;
const CONNECT_TIMEOUT_S = 8;
const SIDE_CONNECT_TIMEOUT_S = 2;
const IDLE_TIMEOUT_S = 10;
const BRIDGED_IDLE_TIMEOUT_S = 60;
const MAX_LIFETIME_S = 300;
const KEEP_ALIVE_S = 60;
const CLOSE_TIMEOUT_S = 2;
const RESOLVE_TTL_MS = 5 * 60_000;
const APPLICATION_NAME = "dataembed";

const ignore = () => null;

const reconnectBackoff = (attempt: number) =>
  (0.5 + Math.random() / 2) * Math.min(3 ** attempt / 100, 20);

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
  sizing: PoolSizing = "pool",
) => {
  assertBetween(connection.port, 1, 65_535, "Port");
  const side = sizing === "side";
  const { bridge } = connection;

  const options: postgres.Options<Record<string, never>> = {
    backoff: reconnectBackoff,
    connect_timeout: side ? SIDE_CONNECT_TIMEOUT_S : CONNECT_TIMEOUT_S,
    connection: { application_name: APPLICATION_NAME },
    database: requireText(connection.database, "Database"),
    debug: false,
    fetch_types: false,
    idle_timeout: bridge === null ? IDLE_TIMEOUT_S : BRIDGED_IDLE_TIMEOUT_S,
    keep_alive: KEEP_ALIVE_S,
    max: side
      ? 1
      : Math.min(Math.max(1, Math.trunc(connection.maxConnections)), MAX_POOL_CONNECTIONS),
    max_lifetime: MAX_LIFETIME_S,
    onnotice: ignore,
    // WARNING: `pass` stays a function, so an empty password never falls back to PGPASSWORD.
    pass: connection.password,
    prepare: false,
    publications: "alltables",
    ssl: tlsOptionsFor(
      connection.sslMode,
      target,
      connection.ca,
      bridge === null ? connection.trust : "bridge",
    ),
    user: requireText(connection.username, "User"),
  };

  return postgres(
    Object.assign(options, {
      host: [target.address],
      max_pipeline: 100,
      port: [connection.port],
      sslnegotiation: null,
      socket: bridge === null ? undefined : () => openBridgeSocket(bridge),
    }),
  );
};

const drainSecondsOf = (connection: ExternalConnection) =>
  Math.ceil((connection.statementTimeoutMs + DEADLINE_GRACE_MS) / 1000);

interface PoolEntry {
  checkedAt: number;
  drainS: number;
  ready: Promise<{ sql: DataSourceSql; target: ResolvedHost }>;
}

const endEntry = async (entry: PoolEntry, timeout: number) => {
  const ready = await entry.ready.catch(() => null);
  await ready?.sql.end({ timeout }).catch(() => null);
};

const pools = new LRUCache<string, PoolEntry>({
  dispose: (entry, _cacheKey, reason) => {
    if (reason === "evict") {
      void endEntry(entry, entry.drainS);
    }
  },
  max: MAX_EXTERNAL_POOLS,
});

const removeEntry = (cacheKey: string, entry: PoolEntry, timeout = entry.drainS) => {
  if (pools.peek(cacheKey) === entry) {
    pools.delete(cacheKey);
  }

  return endEntry(entry, timeout);
};

const resolveTarget = async (connection: ExternalConnection) =>
  connection.bridge === null
    ? await resolveHost(connection, { trust: connection.trust })
    : bridgedHost(connection.host);

const openPool = async (connection: ExternalConnection) => {
  const target = await resolveTarget(connection);

  return { sql: createExternalSql(connection, target), target };
};

const forgetOnFailure = async (cacheKey: string, entry: PoolEntry) => {
  try {
    await entry.ready;
  } catch {
    if (pools.peek(cacheKey) === entry) {
      pools.delete(cacheKey);
    }
  }
};

const openEntry = (connection: ExternalConnection) => {
  const entry: PoolEntry = {
    checkedAt: Date.now(),
    drainS: drainSecondsOf(connection),
    ready: openPool(connection),
  };

  pools.set(connection.cacheKey, entry);
  void forgetOnFailure(connection.cacheKey, entry);

  return entry;
};

const revalidate = async (connection: ExternalConnection, entry: PoolEntry) => {
  entry.checkedAt = Date.now();
  let moved: boolean;

  try {
    const [{ target }, fresh] = await Promise.all([entry.ready, resolveTarget(connection)]);
    moved = !fresh.addresses.includes(target.address);
  } catch (error) {
    moved = connectionKindOf(error) === "blocked_host";

    if (!moved) {
      console.warn(`[data-sources] couldn't check ${connection.host}'s address again`, error);
    }
  }

  if (moved) {
    await removeEntry(connection.cacheKey, entry);
  }
};

export const getExternalPool = async (connection: ExternalConnection) => {
  await assertBridgeOnline(connection.bridge);
  const cached = pools.get(connection.cacheKey);

  if (cached && connection.bridge === null && Date.now() - cached.checkedAt > RESOLVE_TTL_MS) {
    void revalidate(connection, cached);
  }

  const { sql } = await (cached ?? openEntry(connection)).ready;

  return sql;
};

export const evictExternalPool = async (cacheKey: string) => {
  const entry = pools.peek(cacheKey);

  if (entry) {
    await removeEntry(cacheKey, entry);
  }
};

export const closeExternalPools = async () => {
  const entries = [...pools.values()];
  pools.clear();
  await Promise.all(entries.map((entry) => endEntry(entry, CLOSE_TIMEOUT_S)));
};

const sideAddressOf = async (connection: ExternalConnection) => {
  const entry = pools.peek(connection.cacheKey);

  if (entry) {
    const ready = await entry.ready.catch(() => null);

    if (ready) {
      return ready.target;
    }
  }

  return await resolveTarget(connection);
};

/** For work that must not wait behind, or be lost with, the pool's connections. */
export const withSideConnection = async <T>(
  connection: ExternalConnection,
  work: (sql: DataSourceSql) => Promise<T>,
) => {
  await assertBridgeOnline(connection.bridge);
  const sql = createExternalSql(connection, await sideAddressOf(connection), "side");

  try {
    return await work(sql);
  } finally {
    await sql.end({ timeout: 0 });
  }
};
