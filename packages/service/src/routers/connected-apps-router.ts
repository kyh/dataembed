/** Apps connected over OAuth: listing and revoking grants. */
import { listConnectedApps, revokeConnectedApp } from "../oauth/connected-apps";
import { os, requireWorkspace } from "../orpc";

/** The workspace the call acts in. */
const inWorkspace = os.connectedApps.use(requireWorkspace);

export const connectedAppsRouter = {
  list: inWorkspace.list.handler(({ context }) => listConnectedApps(context.workspace)),
  revoke: inWorkspace.revoke.handler(({ context, input }) =>
    revokeConnectedApp(context.workspace, input.app),
  ),
};
