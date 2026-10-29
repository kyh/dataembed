import { WORKSPACE_NAME_MAX_LENGTH } from "@repo/contract/workspace/display-name";

/** Shown when a name is longer than `WORKSPACE_NAME_MAX_LENGTH` (`workspaceNameProblem`). */
export const WORKSPACE_NAME_TOO_LONG = `Use at most ${WORKSPACE_NAME_MAX_LENGTH} characters.`;
