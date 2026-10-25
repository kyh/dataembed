/**
 * `ctx.kv`: small per-workspace plugin storage in `plugin_kv`, namespaced by plugin. Meant for
 * counters, cursors and caches — not records (those belong in objects) and not secrets.
 */
import type { JsonValue } from "@repo/contract/crm/value-schema";
import { and, eq, sql } from "@repo/db";
import { db } from "@repo/db/drizzle-client";
import { pluginKv } from "@repo/db/drizzle-schema";
import type { PluginContext } from "@repo/plugin-sdk/server";

const MAX_KEY_CHARS = 200;
/** Serialized JSON per value. */
const MAX_VALUE_BYTES = 256 * 1024;

const checkKey = (key: string) => {
  if (key.length === 0 || key.length > MAX_KEY_CHARS) {
    throw new Error(`Plugin storage keys must be 1–${MAX_KEY_CHARS} characters.`);
  }
};

/** The kv API for one plugin in one workspace. */
export const createPluginKv = (organizationId: string, pluginId: string): PluginContext["kv"] => {
  const where = (key: string) =>
    and(
      eq(pluginKv.organizationId, organizationId),
      eq(pluginKv.pluginId, pluginId),
      eq(pluginKv.key, key),
    );
  return {
    delete: async (key) => {
      checkKey(key);
      await db.delete(pluginKv).where(where(key));
    },
    get: async (key) => {
      checkKey(key);
      const [row] = await db.select({ value: pluginKv.value }).from(pluginKv).where(where(key));
      return row?.value ?? null;
    },
    set: async (key: string, value: JsonValue) => {
      checkKey(key);
      if (Buffer.byteLength(JSON.stringify(value)) > MAX_VALUE_BYTES) {
        throw new Error(`Plugin storage values must be at most ${MAX_VALUE_BYTES} bytes as JSON.`);
      }
      await db
        .insert(pluginKv)
        .values({ key, organizationId, pluginId, value })
        .onConflictDoUpdate({
          set: { updatedAt: sql`now()`, value },
          target: [pluginKv.organizationId, pluginKv.pluginId, pluginKv.key],
        });
    },
  };
};
