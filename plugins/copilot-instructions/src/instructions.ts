import type { CopilotInstructionsSettings } from "./manifest";

/**
 * The workspace's instructions as the copilot should see them: trimmed (the runtime keeps them
 * within the setting's maximum length), or null when nothing useful is set.
 */
export const workspaceInstructions = (settings: CopilotInstructionsSettings): string | null => {
  const text = settings.instructions.trim();
  return text.length > 0 ? text : null;
};
