import { z } from "zod";

import type { JsonValue } from "@repo/contract/crm/value-schema";

const settingsSchema = z.object({ instructions: z.string() });

/**
 * The workspace's instructions as the copilot should see them: trimmed (the runtime keeps them
 * within the setting's `maxLength`), or null when nothing useful is set.
 */
export const workspaceInstructions = (
  settings: Readonly<Record<string, JsonValue>>,
): string | null => {
  const parsed = settingsSchema.safeParse(settings);
  if (!parsed.success) {
    return null;
  }
  const text = parsed.data.instructions.trim();
  return text.length > 0 ? text : null;
};
