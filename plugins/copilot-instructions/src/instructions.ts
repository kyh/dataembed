import type { CopilotInstructionsSettings } from "./manifest";

export const workspaceInstructions = (settings: CopilotInstructionsSettings): string | null => {
  const text = settings.instructions.trim();
  return text.length > 0 ? text : null;
};
