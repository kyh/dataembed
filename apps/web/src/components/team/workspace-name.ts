import { hasVisibleText, WORKSPACE_NAME_MAX_LENGTH } from "@repo/contract/workspace/display-name";

/** Shown when a name is longer than `WORKSPACE_NAME_MAX_LENGTH`. */
export const WORKSPACE_NAME_TOO_LONG = `Use at most ${WORKSPACE_NAME_MAX_LENGTH} characters.`;

/**
 * Why a name, already collapsed as the server stores it (`collapseDisplayText`), can't be saved,
 * or null when it can. A name with nothing a reader sees (only joiners, say: `hasVisibleText`) is
 * as empty as no name, and the server refuses it too.
 */
export const workspaceNameProblem = (collapsed: string): "empty" | "too-long" | null => {
  if (!hasVisibleText(collapsed)) {
    return "empty";
  }
  return collapsed.length > WORKSPACE_NAME_MAX_LENGTH ? "too-long" : null;
};
