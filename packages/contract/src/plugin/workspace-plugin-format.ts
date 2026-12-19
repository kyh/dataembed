import { z } from "zod";

import type { JsonObject, JsonValue } from "../value/value-schema.ts";
import { isJsonObject } from "../value/value-schema.ts";

/** The workspace plugin format this build writes, stamped on a copy as `format`. */
export const WORKSPACE_PLUGIN_FORMAT = 1;

const UPGRADES: readonly ((manifest: JsonObject) => JsonObject)[] = [];

const writtenFormatSchema = z.number().int().min(1).catch(WORKSPACE_PLUGIN_FORMAT);

/**
 * A manifest read in this build's format, from the one it was written in (none: this one), so a
 * template or a stored plugin outlives a change of format. Each change adds a step to `UPGRADES`,
 * from its format to the next; a newer format than this build's stays as written, for the schema
 * to refuse.
 */
export const inCurrentFormat = (value: JsonValue) => {
  if (!isJsonObject(value)) {
    return value;
  }

  const written = writtenFormatSchema.parse(value.format);

  if (written > WORKSPACE_PLUGIN_FORMAT) {
    return value;
  }

  let upgraded = value;

  for (const upgrade of UPGRADES.slice(written - 1)) {
    upgraded = upgrade(upgraded);
  }

  return { ...upgraded, format: WORKSPACE_PLUGIN_FORMAT };
};
