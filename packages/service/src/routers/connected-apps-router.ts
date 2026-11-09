import { listConnectedApps, revokeConnectedApp } from "../oauth/connected-apps";
import { os, requireWorkspace } from "../orpc";

const inWorkspace = os.connectedApps.use(requireWorkspace);

export const connectedAppsRouter = {
  list: inWorkspace.list.handler(({ context }) => listConnectedApps(context.workspace)),
  revoke: inWorkspace.revoke.handler(({ context, input }) =>
    revokeConnectedApp(context.workspace, input.app),
  ),
};
