import { type } from "@orpc/contract";
import { openapi } from "@orpc/openapi";

import { protectedBase } from "../base";
import type { RecordEventKind } from "../record/record-schema";

/**
 * Request header the browser sends with the organization id its page was rendered for. A session
 * whose workspace has since changed (the person was removed from that one) gets CONFLICT instead
 * of acting in another workspace; API keys and requests without it are unaffected.
 */
export const WORKSPACE_HEADER = "x-dataembed-workspace";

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
