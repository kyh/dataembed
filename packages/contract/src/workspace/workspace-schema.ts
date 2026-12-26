import { z } from "zod";

import { memberRoleSchema, openedAsSchema } from "../member/member-schema.ts";
import type { WorkspaceNameProblem } from "./display-name.ts";
import {
  collapseDisplayText,
  WORKSPACE_NAME_MAX_LENGTH,
  workspaceNameProblem,
} from "./display-name.ts";

export const workspaceSchema = z.object({
  id: z.string(),
  name: z.string(),
  /** Of the person the call acts for: an API key's creator or an app's grantor, now. */
  role: memberRoleSchema,
  slug: z.string(),
});

export type Workspace = z.infer<typeof workspaceSchema>;

export const workspaceSummarySchema = z.object({
  dataSourceCount: z.number(),
  objectCount: z.number(),
  /** Bundled plugins beyond core that are on. */
  optionalPluginsOn: z.number(),
  /** Data sources people connected: a demo is not one. */
  ownDataSourceCount: z.number(),
  workspace: workspaceSchema.extend({ role: openedAsSchema }),
});

export type WorkspaceSummary = z.infer<typeof workspaceSummarySchema>;

export const workspaceListSchema = z.object({
  /** Sorted by name. */
  workspaces: z.array(workspaceSchema),
});

const TYPED_NAME_MAX_LENGTH = 200;

const WORKSPACE_NAME_REFUSALS: Record<WorkspaceNameProblem, string> = {
  empty: "A workspace name needs something visible in it",
  "too-long": `A workspace name takes at most ${WORKSPACE_NAME_MAX_LENGTH} characters`,
};

const workspaceNameSchema = z
  .string()
  .max(TYPED_NAME_MAX_LENGTH)
  .transform(collapseDisplayText)
  .superRefine((name, ctx) => {
    const problem = workspaceNameProblem(name);

    if (problem !== null) {
      ctx.addIssue({ code: "custom", message: WORKSPACE_NAME_REFUSALS[problem] });
    }
  })
  .describe(
    `The workspace's name: one line of at most ${WORKSPACE_NAME_MAX_LENGTH} characters with something visible in it (whitespace runs become one space)`,
  );

export const workspaceNameInput = z.object({ name: workspaceNameSchema });

export const deleteWorkspaceInput = z.object({
  confirmName: z
    .string()
    .min(1)
    .max(TYPED_NAME_MAX_LENGTH)
    .describe(
      "The workspace's name exactly as workspaces_get shows it, to confirm the deletion (nothing is deleted when it doesn't match)",
    ),
});
