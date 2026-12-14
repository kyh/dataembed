import type { AnySchema } from "@orpc/contract";
import { oc } from "@orpc/contract";
import { openapi } from "@orpc/openapi";
import { z } from "zod";

import type { AgentAccess, PeopleAccess } from "./access.ts";
import { access } from "./access.ts";
import { workspaceSlugSchema } from "./workspace/workspace-paths.ts";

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

const workspaceBase = sessionBase
  .errors({
    FORBIDDEN: { message: "Not a member of the workspace, or not allowed to do this in it" },
    NOT_FOUND: { message: "Something the input names doesn't exist in the workspace" },
  })
  .input(workspaceInput);

/** Every workspace call declares its public description and permissions together. */
export const workspaceProcedure = ({
  access: policy,
  ...docs
}: {
  summary: string;
  description?: string;
  access: AgentAccess | PeopleAccess;
}) => workspaceBase.meta(openapi(docs), access(policy));

export const actsInWorkspace = (procedure: {
  "~orpc": { inputSchemas?: readonly AnySchema[] | undefined };
}) => procedure["~orpc"].inputSchemas?.includes(workspaceInput) === true;
