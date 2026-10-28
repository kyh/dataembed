import {
  collapseDisplayText,
  hasVisibleText,
  WORKSPACE_NAME_MAX_LENGTH,
} from "@repo/contract/workspace/display-name";

/** The longest workspace name the forms accept, counted after `normalizeWorkspaceName`. */
export const MAX_WORKSPACE_NAME_LENGTH = WORKSPACE_NAME_MAX_LENGTH;

/** Shown when a name is longer than `MAX_WORKSPACE_NAME_LENGTH`. */
export const WORKSPACE_NAME_TOO_LONG = `Use at most ${MAX_WORKSPACE_NAME_LENGTH} characters.`;

/**
 * A workspace name as it is stored: every run of whitespace, control or invisible format
 * characters (tabs, newlines, zero-width spaces) becomes one space, and the ends are trimmed. It
 * is the server's own rule, and a page shows a name the same way (HTML collapses its whitespace),
 * so what a person sees is what they can type back.
 */
export const normalizeWorkspaceName = (name: string): string => collapseDisplayText(name);

/**
 * Why a name (already normalized) can't be saved, or null when it can. A name with nothing a
 * reader sees (only joiners, say: `hasVisibleText`) is as empty as no name, and the server
 * refuses it too.
 */
export const workspaceNameProblem = (normalized: string): "empty" | "too-long" | null => {
  if (!hasVisibleText(normalized)) {
    return "empty";
  }
  return normalized.length > MAX_WORKSPACE_NAME_LENGTH ? "too-long" : null;
};
