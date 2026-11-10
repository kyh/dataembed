// The provider would grant everything the app asked for when a consent names no scope, and the app
// asks for every scope the MCP challenge lists. The workspace comes from the signed query, which
// nothing can change without breaking its signature.
import { highestScope } from "@repo/contract/access";

import { grantRefusal } from "../workspace/procedure-access";
import { pickOf, pickRefusal } from "./workspace-pick";

interface ConsentAttempt {
  personId: string;
  /** The authorization's signed query, verified. */
  query: string;
  scope: string | undefined;
}

export const consentRefusal = async ({
  personId,
  query,
  scope,
}: ConsentAttempt): Promise<string | null> => {
  const allowed = highestScope(scope?.split(" ") ?? []);
  if (allowed === null) {
    return "The consent must name the scope the person allowed.";
  }
  const pick = await pickOf(personId, query);
  return pick.kind === "picked"
    ? grantRefusal(pick.workspace.role, allowed, "allow")
    : pickRefusal(pick);
};
