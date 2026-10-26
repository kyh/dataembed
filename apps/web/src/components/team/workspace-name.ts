import {
  collapseDisplayText,
  hasVisibleText,
  WORKSPACE_NAME_MAX_LENGTH,
} from "@repo/contract/workspace/display-name";
import type { Workspace } from "@repo/contract/workspace/workspace-contract";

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

/** Whether a workspace's name shows as something on the page, as `normalizeWorkspaceName` has it. */
export const nameShows = (name: string): boolean => hasVisibleText(normalizeWorkspaceName(name));

/**
 * What deleting a workspace asks the person to type: its name as shown, or its slug when the name
 * can't be typed back from the page: it shows as nothing (saved before such names were refused,
 * made only of joiners or tag characters), or it was cut short with "…" (a name saved before the
 * length limit, or a long slug the server shows in place of a blank name).
 */
export const deleteConfirmationText = (workspace: Pick<Workspace, "name" | "slug">): string => {
  const shown = normalizeWorkspaceName(workspace.name);
  return hasVisibleText(shown) && !shown.endsWith("…") ? shown : workspace.slug;
};

/** Characters a reader doesn't see (joiners, variation selectors, tag characters). */
const UNSEEN = /\p{Default_Ignorable_Code_Point}/gu;

/** A name as a reader sees it: normalized, without the characters nobody sees or types. */
const asSeen = (text: string) => normalizeWorkspaceName(text).replace(UNSEEN, "");

/**
 * Whether `typed` confirms deleting a workspace whose confirmation is `expected`
 * (`deleteConfirmationText`): the same text as shown, characters nobody sees aside (a name
 * saved with a trailing joiner is confirmed by typing what it shows). Never an empty match.
 */
export const confirmsDeletion = (typed: string, expected: string): boolean => {
  const seen = asSeen(typed);
  return seen.length > 0 && seen === asSeen(expected);
};
