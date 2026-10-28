/** Apps connected over OAuth: listing and revoking grants, and the workspace pick of an authorization. */
import { listConnectedApps, revokeConnectedApp } from "../oauth/connected-apps";
import { pickOAuthWorkspace } from "../oauth/workspace-pick";
import { os, requireSession, requireWorkspace } from "../orpc";

/** The workspace the call acts in. */
const inWorkspace = os.connectedApps.use(requireWorkspace);
/** A signed-in person approving a connection, whichever workspace their browser is in. */
const signedIn = os.connectedApps.use(requireSession);

export const connectedAppsRouter = {
  list: inWorkspace.list.handler(({ context }) => listConnectedApps(context.workspace)),
  pickWorkspace: signedIn.pickWorkspace.handler(({ context, input }) =>
    pickOAuthWorkspace(
      { sessionId: context.session.session.id, userId: context.session.user.id },
      input.workspace,
    ),
  ),
  revoke: inWorkspace.revoke.handler(({ context, input }) =>
    revokeConnectedApp(context.workspace, input.app),
  ),
};
