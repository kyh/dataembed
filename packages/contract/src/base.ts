/**
 * The builders every procedure starts from. Declared codes reach /openapi.json and typed clients;
 * a plain `throw new ORPCError` with a declared code is reported as defined, so implementations
 * need no `errors` helper.
 */
import type { AnySchema } from "@orpc/contract";
import { oc } from "@orpc/contract";
import { z } from "zod";

import { workspaceSlugSchema } from "./workspace/workspace-paths";

/** What every workspace procedure's input carries besides its own: the workspace, by slug. */
export const workspaceInput = z.object({ workspace: workspaceSlugSchema });
export type WorkspaceInput = z.infer<typeof workspaceInput>;

/**
 * For anyone, signed in or not, outside any workspace (`allowAnyone` in `@repo/service`): what a
 * visitor to the site does. It declares `callers: "anyone"` and is limited per client address.
 */
export const publicBase = oc.errors({
  TOO_MANY_REQUESTS: { message: "Too many calls from this address; wait, then try again" },
  UNAUTHORIZED: { message: "A credential that was refused" },
});

/** For a signed-in person outside any one workspace (`requireSession` in `@repo/service`). */
export const sessionBase = oc.errors({
  UNAUTHORIZED: { message: "No signed-in session, or a credential that was refused" },
});

/**
 * For a call in the workspace its input names (`requireWorkspace`). Each procedure adds its own
 * input (`.input(listRecordsInput)`), which stays slug-free so services, plugin APIs and forms
 * reuse it; oRPC validates and types the two merged.
 */
export const workspaceBase = sessionBase
  .errors({
    FORBIDDEN: { message: "Not a member of the workspace, or not allowed to do this in it" },
    NOT_FOUND: { message: "Something the input names doesn't exist in the workspace" },
  })
  .input(workspaceInput);

/** Whether a procedure acts in a workspace: its input includes `workspaceInput`. */
export const actsInWorkspace = (procedure: {
  "~orpc": { inputSchemas?: readonly AnySchema[] | undefined };
}) => procedure["~orpc"].inputSchemas?.includes(workspaceInput) === true;
