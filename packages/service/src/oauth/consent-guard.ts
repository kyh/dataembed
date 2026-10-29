/**
 * The checks an OAuth consent must pass before the provider stores it (`auth/oauth.ts` runs them
 * before `/oauth2/consent`): scopes reach a grant only downward, and only for the workspace the
 * authorization names.
 *
 * - The consent names its scopes. The provider would grant everything the app asked for when a
 *   consent names none, and the app asks for every scope the MCP server's challenge lists.
 * - The workspace is the one the consent's signed query names (`grantWorkspace`): the query the
 *   consent page showed, which nothing can change without breaking its signature.
 * - Every scope is one the person's role there may grant (`ScopeInfo.grantRole`): a member never
 *   grants an admin scope, an admin never `workspace:delete`.
 */
import { isScope } from "@repo/contract/access";

import { grantRefusal } from "../workspace/procedure-access";
import { grantWorkspace } from "./workspace-pick";

/** A consent being given: who gives it, for which workspace, and what the page sent. */
interface ConsentAttempt {
  personId: string;
  /** The workspace the consent's signed query names (its slug), if any. */
  requestedWorkspace: string | null;
  /** The space-separated scopes the person allowed, as posted. */
  scope: string | undefined;
}

/** Why the consent may not be stored, or null when it may. */
export const consentRefusal = async ({
  personId,
  requestedWorkspace,
  scope,
}: ConsentAttempt): Promise<string | null> => {
  if (scope === undefined) {
    return "The consent must name the scopes the person allowed.";
  }
  const workspace = await grantWorkspace(personId, requestedWorkspace);
  if (workspace === null) {
    return "Pick the workspace to connect the app to first. Start again from the app.";
  }
  const allowed = scope.split(" ").filter(isScope);
  return grantRefusal(workspace.role, allowed, "allow");
};
