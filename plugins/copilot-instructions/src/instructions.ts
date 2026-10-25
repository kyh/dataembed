import { z } from "zod";

import type { JsonValue } from "@repo/contract/crm/value-schema";

import { MAX_INSTRUCTIONS_LENGTH } from "./manifest";

const settingsSchema = z.object({ instructions: z.string() });

/**
 * The workspace's instructions as the copilot should see them: trimmed and capped at
 * {@link MAX_INSTRUCTIONS_LENGTH} characters, or null when nothing useful is set.
 */
export const workspaceInstructions = (
  settings: Readonly<Record<string, JsonValue>>,
): string | null => {
  const parsed = settingsSchema.safeParse(settings);
  if (!parsed.success) {
    return null;
  }
  const text = parsed.data.instructions.trim().slice(0, MAX_INSTRUCTIONS_LENGTH).trimEnd();
  return text.length > 0 ? text : null;
};
