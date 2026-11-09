// Reads parse key by key, so one stored value that no longer fits (the schema changed) falls back
// to its default without losing the others.
import type { JsonObject } from "@repo/contract/crm/value-schema";
import { jsonObjectSchema } from "@repo/contract/crm/value-schema";
import type { PluginManifest } from "@repo/plugin-sdk/manifest";
import { z } from "zod";

import { badRequest } from "../crm/errors";

const jsonSchemas = new WeakMap<z.ZodObject, JsonObject>();

export const settingsJsonSchema = (schema: z.ZodObject): JsonObject => {
  const known = jsonSchemas.get(schema);
  if (known) {
    return known;
  }
  const json = jsonObjectSchema.parse(z.toJSONSchema(schema, { io: "input" }));
  jsonSchemas.set(schema, json);
  return json;
};

const titledSchema = z.object({
  properties: z.record(z.string(), z.object({ title: z.string().optional() }).loose()),
});

const titleOf = (manifest: PluginManifest, key: string) => {
  const parsed = titledSchema.safeParse(settingsJsonSchema(manifest.settings));
  return (parsed.success ? parsed.data.properties[key]?.title : undefined) ?? key;
};

const warned = new Set<string>();

const fittingValues = (manifest: PluginManifest, stored: JsonObject): JsonObject =>
  Object.fromEntries(
    Object.entries(manifest.settings.shape).flatMap(([key, schema]) => {
      const value = stored[key];
      if (value === undefined) {
        return [];
      }
      if (schema.safeParse(value).success) {
        return [[key, value]];
      }
      const warning = `${manifest.id}/${key}`;
      if (!warned.has(warning)) {
        warned.add(warning);
        console.warn(
          `[plugins] ${manifest.id}: the stored "${key}" setting no longer fits; its default applies`,
        );
      }
      return [];
    }),
  );

export const effectiveSettings = (manifest: PluginManifest, stored: JsonObject): JsonObject =>
  jsonObjectSchema.parse(manifest.settings.parse(fittingValues(manifest, stored)));

/** Only declared keys are kept, so values of removed settings don't linger. */
export const applySettingsUpdate = (
  manifest: PluginManifest,
  stored: JsonObject,
  update: JsonObject,
): JsonObject => {
  const declared = manifest.settings.shape;
  const next = new Map(Object.entries(stored));
  for (const [key, value] of Object.entries(update)) {
    const schema = Object.hasOwn(declared, key) ? declared[key] : undefined;
    if (!schema) {
      throw badRequest(`${manifest.name} has no setting "${key}".`);
    }
    if (value === null) {
      next.delete(key);
      continue;
    }
    const parsed = schema.safeParse(value);
    if (!parsed.success) {
      const message = parsed.error.issues[0]?.message ?? "invalid value";
      throw badRequest(`${titleOf(manifest, key)}: ${message}.`);
    }
    next.set(key, value);
  }
  return Object.fromEntries([...next].filter(([key]) => Object.hasOwn(declared, key)));
};
