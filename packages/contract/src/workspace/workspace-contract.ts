import { type } from "@orpc/contract";
import { openapi } from "@orpc/openapi";

import { protectedBase } from "../base";

export interface Workspace {
  id: string;
  name: string;
  /** The caller's role in the workspace (`owner` | `admin` | `member`), or `api_key`. */
  role: string;
  slug: string;
}

export interface WorkspaceSummary {
  /** Recent record activity across the workspace, newest first. */
  activity: {
    actorName: string;
    createdAt: string;
    kind: string;
    objectId: string;
    objectLabel: string;
    recordId: string;
  }[];
  dataSourceCount: number;
  objectCount: number;
  workspace: Workspace;
}

export const workspaceContract = {
  get: protectedBase
    .meta(
      openapi({
        description:
          "Returns the active workspace. The first call bootstraps it: a managed data source with People, Companies and Deals.",
        summary: "Get the workspace",
      }),
    )
    .output(type<WorkspaceSummary>()),
};
