import { type } from "@orpc/contract";
import { openapi } from "@orpc/openapi";

import { protectedBase } from "../base";
import type { RecordEventKind } from "../record/record-schema";

export type WorkspaceRole = "owner" | "admin" | "member" | "api_key";

export interface Workspace {
  id: string;
  name: string;
  /** The caller's role in the workspace, or `api_key` for API-key callers. */
  role: WorkspaceRole;
  slug: string;
}

export interface WorkspaceSummary {
  /** Recent record activity across the workspace, newest first. */
  activity: {
    actorName: string;
    createdAt: string;
    kind: RecordEventKind;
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
