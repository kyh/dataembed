import type { JsonValue, RecordRow } from "@repo/contract/crm/value-schema";
import type { ObjectSchema, PluginContext, RunHandle } from "@repo/plugin-sdk/server";

const unavailable = () => Promise.reject(new Error("Not available in this test"));
const ignore = () => null;

const textOf = (value: JsonValue | undefined): string =>
  value === undefined || value === null ? "" : JSON.stringify(value);

/**
 * Records kept in memory, answering the `iLike` lookups the plugin makes a page at a time
 * (`limit`, default 50; `cursor` is the next offset), like the record service.
 */
export const makeRecordStore = (initial: RecordRow[] = []) => {
  const rows = [...initial];
  const records: PluginContext["records"] = {
    create: ({ values }) => {
      const row: RecordRow = { cells: {}, id: String(rows.length + 1), values };
      rows.push(row);
      return Promise.resolve(row);
    },
    get: unavailable,
    getMany: unavailable,
    list: ({ cursor, filter, limit = 50 }) => {
      const matches = rows.filter((row) =>
        (filter?.conditions ?? []).every(
          (condition) =>
            condition.operator === "iLike" &&
            textOf(row.values[condition.attributeId])
              .toLowerCase()
              .includes(String(condition.value).toLowerCase()),
        ),
      );
      const start = cursor ? Number(cursor) : 0;
      const end = start + limit;
      return Promise.resolve({
        nextCursor: end < matches.length ? String(end) : null,
        referenceLabels: {},
        rows: matches.slice(start, end),
        total: { count: matches.length, exact: true },
      });
    },
    setCells: unavailable,
    update: unavailable,
  };
  return { records, rows };
};

/** A run handle that keeps its log in memory; never cancelled unless `isCancelled` says so. */
export const makeRun = (options: { isCancelled?: () => boolean } = {}) => {
  const { isCancelled = () => false } = options;
  const log: string[] = [];
  const run: RunHandle = {
    id: "run-1",
    isCancelled: () => Promise.resolve(isCancelled()),
    log: (level, message) => {
      log.push(`${level}: ${message}`);
      return Promise.resolve();
    },
  };
  return { log, run };
};

/**
 * A `PluginContext` for unit tests: a fixed actor and workspace, no AI, no secrets, pages that
 * never load, and every other service rejecting. Override the parts a test exercises.
 */
export const makeContext = (
  overrides: Partial<PluginContext> & { schema?: ObjectSchema } = {},
): PluginContext => {
  const { schema, ...rest } = overrides;
  return {
    actor: { id: "user-1", name: "Ada", type: "user" },
    ai: { model: () => Promise.resolve(null), modelId: () => Promise.resolve(null) },
    kv: { delete: unavailable, get: unavailable, set: unavailable },
    log: { error: ignore, info: ignore, warn: ignore },
    objects: {
      createAttribute: unavailable,
      get: () => Promise.resolve(schema ?? null),
      list: unavailable,
    },
    pluginId: "web-search",
    records: makeRecordStore().records,
    runs: { start: unavailable },
    secrets: { get: () => Promise.resolve(null) },
    settings: {},
    signal: new AbortController().signal,
    web: { fetchPage: () => Promise.resolve(null) },
    workspace: { id: "workspace-1", name: "Test" },
    ...rest,
  };
};
