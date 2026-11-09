// The provider would grant everything the app asked for when a consent names no scope, and the app
// asks for every scope the MCP challenge lists. The workspace comes from the signed query, which
// nothing can change without breaking its signature.
import { highestScope } from "@repo/contract/access";

import { grantRefusal } from "../workspace/procedure-access";
import { grantWorkspace } from "./workspace-pick";

interface ConsentAttempt {
  personId: string;
  requestedWorkspace: string | null;
  scope: string | undefined;
}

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
