import { getOAuthProviderState } from "@better-auth/oauth-provider";
import type { Workspace } from "@repo/contract/workspace/workspace-schema";

import { listWorkspaces } from "../workspace/workspaces.ts";

export const WORKSPACE_PARAM = "workspace";

const SIGNING_PARAMS = new Set(["sig", "exp", "ba_iat", "ba_pl", "ba_param"]);

const requestedWorkspaceOf = (query: string | null | undefined) => {
  const requested = new URLSearchParams(query ?? "").get(WORKSPACE_PARAM);

  return requested === "" ? null : requested;
};

/** The workspace a grant is for, as the request and the person's memberships decide it now. */
export type WorkspacePick =
  | { kind: "picked"; workspace: Workspace }
  | { kind: "choose" }
  | { kind: "not-member" }
  | { kind: "none" };

export const pickOf = async (userId: string, query: string | null | undefined) => {
  const { workspaces } = await listWorkspaces(userId);
  const requested = requestedWorkspaceOf(query);
  const [first, ...others] = workspaces;

  if (first === undefined) {
    return { kind: "none" } satisfies WorkspacePick;
  }

  if (requested !== null) {
    const named = workspaces.find((workspace) => workspace.slug === requested);

    return (
      named ? { kind: "picked", workspace: named } : { kind: "not-member" }
    ) satisfies WorkspacePick;
  }

  return (
    others.length === 0 ? { kind: "picked", workspace: first } : { kind: "choose" }
  ) satisfies WorkspacePick;
};

/** The pick for the authorization the provider is handling now. */
export const pickOfCurrentRequest = async (userId: string) => {
  const state = await getOAuthProviderState();

  return await pickOf(userId, state?.query);
};

/** Never echoes the slug asked for: the app controls that text. */
export const pickRefusal = (pick: Exclude<WorkspacePick, { kind: "picked" }>) => {
  switch (pick.kind) {
    case "choose": {
      return "Pick the workspace to connect the app to first. Reload this page to pick one.";
    }

    case "not-member": {
      return "You're not a member of the workspace this request names. Reload this page to pick one of yours.";
    }

    case "none": {
      return "You're not in a workspace yet. Create one, then connect the app again.";
    }

    default: {
      return pick satisfies never;
    }
  }
};

export const authorizeWithWorkspace = (signedQuery: string, workspace: string) => {
  const params = new URLSearchParams(signedQuery);

  for (const name of SIGNING_PARAMS) {
    params.delete(name);
  }

  params.set(WORKSPACE_PARAM, workspace);

  return `/api/auth/oauth2/authorize?${params.toString()}`;
};
