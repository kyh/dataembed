import type { JsonValue, RecordRow } from "@repo/contract/crm/value-schema";
import type { ObjectSchema, PluginContext, RunHandle } from "@repo/plugin-sdk/server";
import { makePluginContext } from "@repo/plugin-sdk/testing";

import { manifest } from "../manifest";

const unavailable = () => Promise.reject(new Error("Not available in this test"));

const textOf = (value: JsonValue | undefined): string =>
  value === undefined || value === null ? "" : JSON.stringify(value);

/**
 * Records kept in memory, answering the `iLike` lookups the plugin makes a page at a time
 * (`limit`, default 50; `cursor` is the next offset; the first page counts them), like the
 * record service.
 */
export const makeRecordStore = (initial: RecordRow[] = []) => {
  const rows = [...initial];
  const records: PluginContext["records"] = {
    create: ({ values }) => {
      const row: RecordRow = { cells: {}, id: String(rows.length + 1), values };
      rows.push(row);
      return Promise.resolve({ ...row, readBack: true });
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
        total: cursor ? null : { count: matches.length, exact: true },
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
 * The SDK's test context (`makePluginContext`) as web-search, with the manifest's default
 * settings, an empty record store and `objects.get` answering `schema` (null without one).
 */
export const makeContext = (
  overrides: Partial<PluginContext> & { schema?: ObjectSchema } = {},
): PluginContext => {
  const { schema, ...rest } = overrides;
  return makePluginContext({
    objects: {
      createAttribute: unavailable,
      get: () => Promise.resolve(schema ?? null),
      list: unavailable,
    },
    pluginId: "web-search",
    records: makeRecordStore().records,
    settings: {
      maxQueries: manifest.settings.maxQueries.default,
      maxResults: manifest.settings.maxResults.default,
    },
    ...rest,
  });
};
