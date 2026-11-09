// A plain `throw new ORPCError` with a declared code is reported as defined, so implementations
// need no `errors` helper.
import type { AnySchema } from "@orpc/contract";
import { oc } from "@orpc/contract";
import { z } from "zod";

import { workspaceSlugSchema } from "./workspace/workspace-paths";

export const workspaceInput = z.object({ workspace: workspaceSlugSchema });
export type WorkspaceInput = z.infer<typeof workspaceInput>;

/** Declares `callers: "anyone"` and is limited per client address (`allowAnyone`). */
export const publicBase = oc.errors({
  TOO_MANY_REQUESTS: { message: "Too many calls from this address; wait, then try again" },
  UNAUTHORIZED: { message: "A credential that was refused" },
});

export const sessionBase = oc.errors({
  UNAUTHORIZED: { message: "No signed-in session, or a credential that was refused" },
});

/**
 * Each procedure adds its own input, which stays slug-free so services, plugin APIs and forms
 * reuse it; oRPC validates and types the two merged.
 */
export const workspaceBase = sessionBase
  .errors({
    FORBIDDEN: { message: "Not a member of the workspace, or not allowed to do this in it" },
    NOT_FOUND: { message: "Something the input names doesn't exist in the workspace" },
  })
  .input(workspaceInput);

export const actsInWorkspace = (procedure: {
  "~orpc": { inputSchemas?: readonly AnySchema[] | undefined };
}) => procedure["~orpc"].inputSchemas?.includes(workspaceInput) === true;
