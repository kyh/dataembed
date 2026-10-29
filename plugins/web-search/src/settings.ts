import { z } from "zod";

import type { JsonValue } from "@repo/contract/crm/value-schema";

const settingsSchema = z.object({ maxQueries: z.number(), maxResults: z.number() });

/**
 * `ctx.settings`, typed. The runtime already applied the manifest's defaults and bounds: a stored
 * value that no longer fits its descriptor reads as the default.
 */
export const parseSettings = (settings: Readonly<Record<string, JsonValue>>) =>
  settingsSchema.parse(settings);
