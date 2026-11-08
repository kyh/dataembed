import { z } from "zod";

import {
  collapseDisplayText,
  WORKSPACE_NAME_MAX_LENGTH,
  workspaceNameProblem,
} from "@repo/contract/workspace/display-name";

/** Shown when a name is longer than `WORKSPACE_NAME_MAX_LENGTH` (`workspaceNameProblem`). */
const WORKSPACE_NAME_TOO_LONG = `Use at most ${WORKSPACE_NAME_MAX_LENGTH} characters.`;

const problemOf = (typed: string) => workspaceNameProblem(collapseDisplayText(typed));

/**
 * A workspace name as typed, judged as the service stores it (collapsed, then
 * `workspaceNameProblem`): the workspace forms' field validator.
 */
export const typedWorkspaceName = z
  .string()
  .refine((typed) => problemOf(typed) !== "empty", "Enter a name.")
  .refine((typed) => problemOf(typed) !== "too-long", WORKSPACE_NAME_TOO_LONG);
