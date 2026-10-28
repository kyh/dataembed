/**
 * The checks an OAuth consent must pass before the provider stores it (`auth/oauth.ts` runs them
 * before `/oauth2/consent`): scopes reach a grant only downward, and only for the workspace the
 * consent page showed.
 *
 * - The consent names its scopes. The provider would grant everything the app asked for when a
 *   consent names none, and the app asks for every scope the MCP server's challenge lists.
 * - The workspace the page showed (sent in `WORKSPACE_HEADER`) is the one the grant is for
 *   (`grantWorkspace`): a pick changed in another tab can't redirect it.
 * - Every scope is one the person's role there may grant (`ScopeInfo.grantRole`): a member never
 *   grants an admin scope, an admin never `workspace:delete`.
 */
import type { Scope } from "@repo/contract/access";
import { roleReaches, scopeInfo, scopeSchema } from "@repo/contract/access";

import type { WorkspaceCreator } from "../crm/team";
import { grantWorkspace } from "./workspace-pick";

/** A consent being given: who gives it, for which pick, and what the page sent. */
export interface ConsentAttempt {
  person: WorkspaceCreator;
  /** The session's pick (`connectedApps.pickWorkspace`), if any. */
  pickedWorkspaceId: string | null;
  /** The workspace the consent page showed. */
  postedWorkspaceId: string | null;
  /** The space-separated scopes the person allowed, as posted. */
  scope: string | undefined;
}

const listed = (scopes: readonly Scope[]) =>
  scopes.map((scope) => `${scopeInfo(scope).label} (${scope})`).join(", ");

/** Why the consent may not be stored, or null when it may. */
export const consentRefusal = async ({
  person,
  pickedWorkspaceId,
  postedWorkspaceId,
  scope,
}: ConsentAttempt): Promise<string | null> => {
  if (scope === undefined) {
    return "The consent must name the scopes the person allowed.";
  }
  const workspace = await grantWorkspace(person, pickedWorkspaceId);
  if (workspace === null) {
    return "Pick the workspace to connect the app to first. Start again from the app.";
  }
  if (postedWorkspaceId !== workspace.organizationId) {
    return "This page showed another workspace than the one being connected. Start again from the app.";
  }
  const aboveRole = scope
    .split(" ")
    .flatMap((token) => {
      const parsed = scopeSchema.safeParse(token);
      return parsed.success ? [parsed.data] : [];
    })
    .filter((allowed) => !roleReaches(workspace.role, scopeInfo(allowed).grantRole));
  if (aboveRole.length > 0) {
    const ownerOnly = aboveRole.every((allowed) => scopeInfo(allowed).grantRole === "owner");
    return `${ownerOnly ? "Only an owner" : "Only owners and admins"} can allow ${listed(aboveRole)}.`;
  }
  return null;
};
