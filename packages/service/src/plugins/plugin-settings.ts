/**
 * Plugin settings: the non-secret values a manifest declares (`settings: { key: descriptor }`),
 * stored per workspace in `plugin_installation.settings`. Reads apply the manifest's defaults and
 * drop stored values that no longer fit their descriptor (a manifest changed since); writes are
 * validated against the descriptors.
 */
import type { PluginSettingInfo } from "@repo/contract/plugin/plugin-schema";
import type { JsonObject, JsonValue } from "@repo/contract/crm/value-schema";
import type { PluginManifest, SettingDescriptor } from "@repo/plugin-sdk/manifest";
import { z } from "zod";

import { badRequest } from "../crm/errors";

const MAX_STRING_CHARS = 1000;
const MAX_TEXT_CHARS = 20_000;
const WHOLE_NUMBER = "must be a whole number";

/** The longest value a `string` or `text` setting takes; null for other types. */
const maxLengthOf = (descriptor: SettingDescriptor): number | null => {
  switch (descriptor.type) {
    case "string": {
      return descriptor.maxLength ?? MAX_STRING_CHARS;
    }
    case "text": {
      return descriptor.maxLength ?? MAX_TEXT_CHARS;
    }
    default: {
      return null;
    }
  }
};

/** The schema a stored or submitted value must satisfy. */
const valueSchemaOf = (descriptor: SettingDescriptor): z.ZodType<JsonValue> => {
  switch (descriptor.type) {
    case "string":
    case "text": {
      const maxLength = maxLengthOf(descriptor) ?? MAX_TEXT_CHARS;
      return z.string().max(maxLength, `must be at most ${maxLength} characters`);
    }
    case "number": {
      const { integer, max, min } = descriptor;
      return z
        .number()
        .refine((value) => !integer || Number.isInteger(value), WHOLE_NUMBER)
        .refine((value) => min === undefined || value >= min, `must be at least ${min}`)
        .refine((value) => max === undefined || value <= max, `must be at most ${max}`);
    }
    case "boolean": {
      return z.boolean();
    }
    case "select": {
      const values = descriptor.options.map((option) => option.value);
      return z
        .string()
        .refine((value) => values.includes(value), `must be one of ${values.join(", ")}`);
    }
    default: {
      const unknownType: never = descriptor;
      return unknownType;
    }
  }
};

const defaultOf = (descriptor: SettingDescriptor): JsonValue => descriptor.default ?? null;

/** Every declared setting's value for the workspace: stored when valid, else the default. */
export const effectiveSettings = (manifest: PluginManifest, stored: JsonObject): JsonObject =>
  Object.fromEntries(
    Object.entries(manifest.settings).map(([key, descriptor]) => {
      const parsed = valueSchemaOf(descriptor).safeParse(stored[key]);
      return [key, parsed.success ? parsed.data : defaultOf(descriptor)];
    }),
  );

/** The settings as the plugins API lists them, with their current values. */
export const settingInfos = (manifest: PluginManifest, stored: JsonObject): PluginSettingInfo[] => {
  const values = effectiveSettings(manifest, stored);
  return Object.entries(manifest.settings).map(([key, descriptor]) => ({
    default: defaultOf(descriptor),
    description: descriptor.description ?? null,
    integer: descriptor.type === "number" && descriptor.integer === true,
    key,
    label: descriptor.label,
    max: descriptor.type === "number" ? (descriptor.max ?? null) : null,
    maxLength: maxLengthOf(descriptor),
    min: descriptor.type === "number" ? (descriptor.min ?? null) : null,
    options: descriptor.type === "select" ? descriptor.options : null,
    placeholder:
      descriptor.type === "string" || descriptor.type === "text"
        ? (descriptor.placeholder ?? null)
        : null,
    type: descriptor.type,
    value: values[key] ?? null,
  }));
};

/**
 * Applies a partial settings update to the stored values: each key must be declared and its
 * value valid (BAD_REQUEST otherwise); `null` resets a setting to its default.
 */
export const applySettingsUpdate = (
  manifest: PluginManifest,
  stored: JsonObject,
  update: JsonObject,
): JsonObject => {
  const next = new Map(Object.entries(stored));
  for (const [key, value] of Object.entries(update)) {
    const descriptor = Object.hasOwn(manifest.settings, key) ? manifest.settings[key] : undefined;
    if (!descriptor) {
      throw badRequest(`${manifest.name} has no setting "${key}".`);
    }
    if (value === null) {
      next.delete(key);
      continue;
    }
    const parsed = valueSchemaOf(descriptor).safeParse(value);
    if (!parsed.success) {
      const message = parsed.error.issues[0]?.message ?? "invalid value";
      throw badRequest(
        message === WHOLE_NUMBER
          ? `${descriptor.label} ${WHOLE_NUMBER}.`
          : `${descriptor.label}: ${message}.`,
      );
    }
    next.set(key, parsed.data);
  }
  // Keep only declared keys, so values of removed settings don't linger.
  return Object.fromEntries([...next].filter(([key]) => Object.hasOwn(manifest.settings, key)));
};
