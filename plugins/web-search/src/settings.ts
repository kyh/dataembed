import { z } from "zod";

import type { JsonValue } from "@repo/contract/crm/value-schema";

import { manifest } from "./manifest";

export interface WebSearchSettings {
  maxQueries: number;
  maxResults: number;
}

const { maxQueries, maxResults } = manifest.settings;

/** A whole number in the setting's range, else its default. */
const boundedInteger = (setting: { default: number; max: number; min: number }) =>
  z
    .number()
    .transform((value) => Math.min(setting.max, Math.max(setting.min, Math.round(value))))
    .default(setting.default);

const settingsSchema = z.object({
  maxQueries: boundedInteger(maxQueries),
  maxResults: boundedInteger(maxResults),
});

const DEFAULT_SETTINGS: WebSearchSettings = {
  maxQueries: maxQueries.default,
  maxResults: maxResults.default,
};

/**
 * The plugin's settings from `ctx.settings`, clamped to the manifest's ranges. The runtime
 * already applies defaults; this keeps a hand-edited or stale value from breaking a run.
 */
export const parseSettings = (settings: Readonly<Record<string, JsonValue>>): WebSearchSettings => {
  const parsed = settingsSchema.safeParse(settings);
  return parsed.success ? parsed.data : DEFAULT_SETTINGS;
};
