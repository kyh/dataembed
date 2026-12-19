import { z } from "zod";

import type { JsonObject, JsonValue } from "../value/value-schema.ts";
import { isJsonObject } from "../value/value-schema.ts";

type Upgrade = (value: JsonObject) => JsonObject;

/**
 * Reads a JSON shape in this build's format, from the one it was written in (none: this one), so
 * what was written outlives a change of format. Each change adds a step to `upgrades`, from its
 * format to the next; a newer format than this build's stays as written, for the schema to refuse.
 */
export const formatReader = (current: number, upgrades: readonly Upgrade[]) => {
  const writtenSchema = z.number().int().min(1).catch(current);

  return (value: JsonValue) => {
    if (!isJsonObject(value)) {
      return value;
    }

    const written = writtenSchema.parse(value.format);

    if (written > current) {
      return value;
    }

    let upgraded = value;

    for (const upgrade of upgrades.slice(written - 1)) {
      upgraded = upgrade(upgraded);
    }

    return { ...upgraded, format: current };
  };
};

/** The workspace plugin format this build writes, stamped on a copy as `format`. */
export const WORKSPACE_PLUGIN_FORMAT = 1;

/** A manifest, stored or pasted, in this build's format. */
export const inCurrentFormat = formatReader(WORKSPACE_PLUGIN_FORMAT, []);
