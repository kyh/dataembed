// The pick rides in the authorization request (`workspace`, a slug), never the session: the
// provider passes unknown parameters through and signs them into the consent page's query. A signed
// query can't take a parameter more and `/oauth2/continue` takes none, so a pick restarts the
// authorization as a new request, which the provider checks again from the start.
import { getOAuthProviderState } from "@better-auth/oauth-provider";
import type { WorkspaceMembership } from "@repo/contract/workspace/workspace-schema";

import { listWorkspaces } from "../crm/team";

export const WORKSPACE_PARAM = "workspace";

const SIGNING_PARAMS = new Set(["sig", "exp", "ba_iat", "ba_pl", "ba_param"]);

const requestedWorkspaceOf = (query: string | null | undefined) =>
  new URLSearchParams(query ?? "").get(WORKSPACE_PARAM) || null;

/** The workspace a grant is for, as the request and the person's memberships decide it now. */
export type WorkspacePick =
  | { kind: "picked"; workspace: WorkspaceMembership }
  /** None named, and they're in several. */
  | { kind: "choose" }
  /** Named one that isn't theirs: the same answer whether or not it exists. */
  | { kind: "not-member" }
  /** In no workspace at all, whatever the request names. */
  | { kind: "none" };

export const pickOf = async (
  userId: string,
  query: string | null | undefined,
): Promise<WorkspacePick> => {
  const { workspaces } = await listWorkspaces(userId);
  const requested = requestedWorkspaceOf(query);
  const [first, ...others] = workspaces;
  if (first === undefined) {
    return { kind: "none" };
  }
  if (requested !== null) {
    const named = workspaces.find((workspace) => workspace.slug === requested);
    return named ? { kind: "picked", workspace: named } : { kind: "not-member" };
  }
  return others.length === 0 ? { kind: "picked", workspace: first } : { kind: "choose" };
};

/** The pick for the authorization the provider is handling now. */
export const pickOfCurrentRequest = async (userId: string) => {
  const state = await getOAuthProviderState();
  return pickOf(userId, state?.query);
};

/** Never echoes the slug asked for: the app controls that text. */
export const pickRefusal = (pick: Exclude<WorkspacePick, { kind: "picked" }>): string => {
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

export const authorizeWithWorkspace = (signedQuery: string, workspace: string): string => {
  const params = new URLSearchParams(signedQuery);
  for (const name of SIGNING_PARAMS) {
    params.delete(name);
  }
  params.set(WORKSPACE_PARAM, workspace);
  return `/api/auth/oauth2/authorize?${params.toString()}`;
};
