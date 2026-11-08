/**
 * The checks an OAuth consent must pass before the provider stores it (`auth/oauth.ts` runs them
 * before `/oauth2/consent`): a scope reaches a grant only downward, and only for the workspace the
 * authorization names.
 *
 * - The consent names its scope. The provider would grant everything the app asked for when a
 *   consent names none, and the app asks for every scope the MCP server's challenge lists.
 * - The workspace is the one the consent's signed query names (`grantWorkspace`): the query the
 *   consent page showed, which nothing can change without breaking its signature.
 * - The highest scope it allows is within the person's role's ceiling there (`roleCeiling`): a
 *   member never grants admin.
 */
import { highestScope } from "@repo/contract/access";

import { grantRefusal } from "../workspace/procedure-access";
import { grantWorkspace } from "./workspace-pick";

/** A consent being given: who gives it, for which workspace, and what the page sent. */
interface ConsentAttempt {
  personId: string;
  /** The workspace the consent's signed query names (its slug), if any. */
  requestedWorkspace: string | null;
  /** The space-separated scopes the person allowed, as posted: every level up to theirs. */
  scope: string | undefined;
}

/** Why the consent may not be stored, or null when it may. */
export const consentRefusal = async ({
  personId,
  requestedWorkspace,
  scope,
}: ConsentAttempt): Promise<string | null> => {
  const allowed = highestScope(scope?.split(" ") ?? []);
  if (allowed === null) {
    return "The consent must name the scope the person allowed.";
  }
  const workspace = await grantWorkspace(personId, requestedWorkspace);
  if (workspace === null) {
    return "Pick the workspace to connect the app to first. Start again from the app.";
  }
  return grantRefusal(workspace.role, allowed, "allow");
};
